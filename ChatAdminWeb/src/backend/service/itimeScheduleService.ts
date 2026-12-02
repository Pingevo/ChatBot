export interface ItimeWindow { from: string; to: string; from_unix: number; to_unix: number; kind: "shift" | "ot"; pending?: boolean; uncertain?: boolean }
export interface ItimeDay {
  date: string;
  status: string;
  shift: { from: string; to: string; from_unix: number; to_unix: number } | null;
  break: { from: string; to: string; from_unix: number; to_unix: number } | null;
  leave: { half: string | null; pending: boolean; items: { leave_name: string; start: string; end: string; status: string; pending: boolean }[] } | null;
  check_in: { unix: number; str: string } | null;
  check_out: { unix: number; str: string } | null;
  working: ItimeWindow[];
}
export interface ItimeUser { user_id: string; emp_id: string; username?: string; email: string; name: string; nickname: string; department?: string; days: ItimeDay[] }
export interface ItimeSchedule { success: true; date_from: string; date_to: string; generated_at: string; departments?: string[]; count: number; users: ItimeUser[] }

const TTL_MS = 5 * 60 * 1000;
const staleMaxMs = 15 * 60 * 1000;
const DEPARTMENTS = ["Customer Service", "Technical Service", "Sale Support"] as const;
const cache = new Map<string, { loadedAt: number; data: ItimeSchedule }>();
const inflight = new Map<string, Promise<ItimeSchedule>>();

export function bangkokDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function bangkokNextMidnight(date: Date): Date {
  return new Date(Date.parse(`${bangkokDate(date)}T00:00:00+07:00`) + 86400000);
}

export async function getItimeSchedule(from: string, to: string): Promise<{ data: ItimeSchedule; loadedAt: number; stale: boolean } | null> {
  const token = process.env.ITIME_SCHEDULE_TOKEN;
  if (!token) return null;
  const key = `${from}:${to}`;
  const prior = cache.get(key);
  if (prior && Date.now() - prior.loadedAt < TTL_MS) return { ...prior, stale: false };
  let request = inflight.get(key);
  if (!request) {
    const url = new URL("https://sv.time.digital.in.th/api/schedule");
    for (const department of DEPARTMENTS) url.searchParams.append("department", department);
    url.searchParams.set("date_from", from);
    url.searchParams.set("date_to", to);
    request = fetch(url, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(8000) })
      .then(async (response) => {
        if (!response.ok) throw new Error(`iTime HTTP ${response.status}`);
        const body = await response.json() as ItimeSchedule;
        if (body.success !== true || !Array.isArray(body.users)) throw new Error("iTime invalid response");
        cache.set(key, { data: body, loadedAt: Date.now() });
        return body;
      }).finally(() => { inflight.delete(key); });
    inflight.set(key, request);
  }
  try {
    const data = await request;
    return { data, loadedAt: cache.get(key)!.loadedAt, stale: false };
  } catch (error) {
    console.error("[itime-schedule] refresh failed", error instanceof Error ? error.message : "unknown");
    return prior && Date.now() - prior.loadedAt < staleMaxMs ? { ...prior, stale: true } : null;
  }
}

export function scheduleWorkingNow(user: ItimeUser, unix: number, lunchShift?: "12" | "13"): boolean {
  for (const day of user.days) {
    for (const window of day.working) {
      if (unix < window.from_unix || unix >= window.to_unix) continue;
      const overtimeBreakStart = Date.parse(`${day.date}T18:00:00+07:00`) / 1000;
      if (overtimeBreakStart <= unix && unix < overtimeBreakStart + 1800) continue;
      if (window.kind === "ot") return true;
      if (lunchShift) {
        const start = Date.parse(`${day.date}T${lunchShift}:00:00+07:00`) / 1000;
        if (start <= unix && unix < start + 3600) continue;
        return true;
      }
      if (!day.break || unix < day.break.from_unix || unix >= day.break.to_unix) return true;
    }
  }
  return false;
}

export function normalizedEmail(email: string): string { return email.trim().toLowerCase(); }

// จับคู่แอดมินกับพนักงาน iTime: username (อีเมลบริษัท @itsr.co.th) ก่อน แล้วค่อย email (อีเมลส่วนตัว)
export function findItimeUser(users: ItimeUser[], adminEmail: string | undefined): ItimeUser | undefined {
  const target = normalizedEmail(adminEmail || "");
  if (!target) return undefined;
  return users.find((user) => user.username && normalizedEmail(user.username) === target)
      || users.find((user) => user.email && normalizedEmail(user.email) === target);
}

export function findAdminForItimeUser<T extends { admin_id: string; email?: string; username?: string }>(admins: T[], user: Pick<ItimeUser, "username" | "email">): T | undefined {
  const companyEmail = normalizedEmail(user.username || "");
  const byCompanyEmail = companyEmail && admins.find((admin) =>
    normalizedEmail(admin.email || "") === companyEmail || normalizedEmail(admin.username || "") === companyEmail
  );
  if (byCompanyEmail) return byCompanyEmail;
  const personalEmail = normalizedEmail(user.email || "");
  return personalEmail ? admins.find((admin) =>
    normalizedEmail(admin.email || "") === personalEmail || normalizedEmail(admin.username || "") === personalEmail
  ) : undefined;
}
