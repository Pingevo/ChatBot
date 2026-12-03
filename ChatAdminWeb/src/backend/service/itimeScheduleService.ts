import { ITIME_TEAM_DEPARTMENTS } from "../../lib/teamDepartments";

export interface ItimeWindow { from: string; to: string; from_unix: number; to_unix: number; kind: "shift" | "ot"; pending?: boolean; uncertain?: boolean }
export interface ItimeLeaveItem { leave_name: string; start: string; end: string; status: string; pending: boolean }
export interface ItimeDay {
  date: string;
  status: string;
  shift: { from: string; to: string; from_unix: number; to_unix: number } | null;
  break: { from: string; to: string; from_unix: number; to_unix: number } | null;
  leave: { half: string | null; pending: boolean; items: ItimeLeaveItem[] } | null;
  check_in: { unix: number; str: string } | null;
  check_out: { unix: number; str: string } | null;
  working: ItimeWindow[];
}
export interface ItimeUser { user_id: string; emp_id: string; username?: string; email: string; name: string; nickname: string; department?: string; days: ItimeDay[] }
export interface ItimeSchedule { success: true; date_from: string; date_to: string; generated_at: string; departments?: string[]; count: number; users: ItimeUser[] }

const TTL_MS = 5 * 60 * 1000;
const staleMaxMs = 15 * 60 * 1000;
const cache = new Map<string, { loadedAt: number; data: ItimeSchedule }>();
const inflight = new Map<string, Promise<ItimeSchedule>>();

export type ScheduleAvailabilityReason = "working" | "lunch" | "leave" | "manual_pause" | "ot_gap" | "ot_closed" | "off_shift" | "unknown";
export interface ScheduleAvailabilityOptions {
  lunchShift?: "12" | "13";
  businessHoursStart?: string;
  businessHoursEnd?: string;
  otGapMinutes?: number;
  otOptInForDate?: string;
  manualAccepting?: boolean;
  manualChatUntil?: Date;
}
export interface ScheduleAvailability { accepting: boolean; reason: ScheduleAvailabilityReason; transitionAt?: number }
export interface ScheduleConfig { business_hours_start: string; business_hours_end: string; ot_gap_minutes: number }
export interface AdminScheduleAvailabilityProfile {
  email: string;
  is_accepting_chats?: boolean;
  lunch_shift?: "12" | "13";
  manual_chat_until?: Date | string;
  ot_accepting_date?: string;
}

export function isLunchShift(value: unknown): value is "12" | "13" {
  return value === "12" || value === "13";
}

export function validateScheduleConfig(
  current: ScheduleConfig,
  updates: Partial<ScheduleConfig>
): { ok: true; value: ScheduleConfig } | { ok: false; error: string } {
  const value = { ...current, ...updates };
  const start = _clockMinutes(value.business_hours_start);
  const end = _clockMinutes(value.business_hours_end);
  if (start === null || end === null) return { ok: false, error: "business hours must use HH:mm" };
  if (end <= start) return { ok: false, error: "business_hours_end must be later than business_hours_start" };
  if (!Number.isInteger(value.ot_gap_minutes) || value.ot_gap_minutes < 0) {
    return { ok: false, error: "ot_gap_minutes must be a non-negative integer" };
  }
  return { ok: true, value };
}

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
    for (const department of ITIME_TEAM_DEPARTMENTS) url.searchParams.append("department", department);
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

function _clockMinutes(value: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(value)) return null;
  const [hour, minute] = value.split(":").map(Number);
  return hour <= 23 && minute <= 59 ? hour * 60 + minute : null;
}

function _bangkokTimestampUnix(value: string): number | null {
  const timestamp = Date.parse(`${value.trim().replace(" ", "T")}+07:00`) / 1000;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function _availabilityStateAt(user: ItimeUser, unix: number, options: ScheduleAvailabilityOptions): Omit<ScheduleAvailability, "transitionAt"> {
  const today = bangkokDate(new Date(unix * 1000));
  const currentDay = user.days.find((day) => day.date === today);
  if (!currentDay) return { accepting: false, reason: "unknown" };

  const leaves = user.days.flatMap((day) => (day.leave?.items || []).flatMap((item) => {
    if (item.status === "cancelled") return [];
    const start = _bangkokTimestampUnix(item.start);
    const end = _bangkokTimestampUnix(item.end);
    return start !== null && end !== null && end > start ? [{ start, end }] : [];
  }));
  if (leaves.some((interval) => interval.start <= unix && unix < interval.end)) {
    return { accepting: false, reason: "leave" };
  }

  const manualUntil = options.manualChatUntil ? options.manualChatUntil.getTime() / 1000 : 0;
  if (options.manualAccepting === false && manualUntil > unix) return { accepting: false, reason: "manual_pause" };

  for (const day of user.days) {
    for (const window of day.working) {
      if (unix < window.from_unix || unix >= window.to_unix) continue;
      if (window.kind === "shift") {
        if (options.lunchShift) {
          const start = _bangkokTimestampUnix(`${day.date} ${options.lunchShift}:00`);
          if (start !== null && start <= unix && unix < start + 3600) return { accepting: false, reason: "lunch" };
        } else if (day.break && day.break.from_unix <= unix && unix < day.break.to_unix) {
          return { accepting: false, reason: "lunch" };
        }
        return { accepting: true, reason: "working" };
      }

      const businessEnd = options.businessHoursEnd || "18:00";
      const gapStart = _bangkokTimestampUnix(`${day.date} ${businessEnd}:00`);
      const gapEnd = gapStart === null ? null : gapStart + Math.max(0, options.otGapMinutes ?? 30) * 60;
      if (gapStart !== null && gapEnd !== null && gapStart <= unix && unix < gapEnd) {
        return { accepting: false, reason: "ot_gap" };
      }
      if (options.otOptInForDate !== day.date) return { accepting: false, reason: "ot_closed" };
      return { accepting: true, reason: "working" };
    }
  }
  return { accepting: false, reason: "off_shift" };
}

function _scheduleBoundaries(user: ItimeUser, options: ScheduleAvailabilityOptions): number[] {
  const boundaries: number[] = [];
  const add = (value: number | null | undefined) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) boundaries.push(value);
  };
  for (const day of user.days) {
    for (const window of day.working) {
      add(window.from_unix);
      add(window.to_unix);
      if (window.kind === "ot") {
        const gapStart = _bangkokTimestampUnix(`${day.date} ${options.businessHoursEnd || "18:00"}:00`);
        if (gapStart !== null) {
          add(gapStart);
          add(gapStart + Math.max(0, options.otGapMinutes ?? 30) * 60);
        }
      }
    }
    if (day.break) {
      add(day.break.from_unix);
      add(day.break.to_unix);
    }
    if (options.lunchShift) {
      const lunchStart = _bangkokTimestampUnix(`${day.date} ${options.lunchShift}:00`);
      if (lunchStart !== null) {
        add(lunchStart);
        add(lunchStart + 3600);
      }
    }
    for (const item of day.leave?.items || []) {
      if (item.status === "cancelled") continue;
      add(_bangkokTimestampUnix(item.start));
      add(_bangkokTimestampUnix(item.end));
    }
  }
  if (options.manualChatUntil) add(options.manualChatUntil.getTime() / 1000);
  return [...new Set(boundaries)].sort((a, b) => a - b);
}

export function scheduleAvailabilityAt(user: ItimeUser, unix: number, options: ScheduleAvailabilityOptions = {}): ScheduleAvailability {
  const state = _availabilityStateAt(user, unix, options);
  const transitionAt = _scheduleBoundaries(user, options).find((boundary) => {
    if (boundary <= unix) return false;
    const next = _availabilityStateAt(user, boundary, options);
    return next.accepting !== state.accepting || next.reason !== state.reason;
  });
  return { ...state, ...(transitionAt === undefined ? {} : { transitionAt }) };
}

export function scheduleWorkingNow(user: ItimeUser, unix: number, lunchShift?: "12" | "13"): boolean {
  return scheduleAvailabilityAt(user, unix, { lunchShift }).accepting;
}

export function scheduleAvailabilityForAdmin(
  admin: AdminScheduleAvailabilityProfile,
  user: ItimeUser | undefined,
  unix: number,
  config: ScheduleConfig,
): ScheduleAvailability {
  const nowMs = unix * 1000;
  const manualUntil = admin.manual_chat_until ? new Date(admin.manual_chat_until) : undefined;
  const manualActive = !!manualUntil && manualUntil.getTime() > nowMs;
  const fallbackAccepting = (!!manualUntil && manualUntil.getTime() <= nowMs) || admin.is_accepting_chats !== false;
  if (!user || !["Customer Service", "Technical Service", "Sale Support"].includes(user.department || "")) {
    return { accepting: fallbackAccepting, reason: "unknown" };
  }
  return scheduleAvailabilityAt(user, unix, {
    lunchShift: admin.lunch_shift,
    businessHoursStart: config.business_hours_start,
    businessHoursEnd: config.business_hours_end,
    otGapMinutes: config.ot_gap_minutes,
    otOptInForDate: admin.ot_accepting_date,
    manualAccepting: manualActive ? admin.is_accepting_chats !== false : true,
    manualChatUntil: manualUntil,
  });
}

export function acceptanceStateFromSchedule(availability: ScheduleAvailability): "accepting" | "paused" | "unknown" {
  if (availability.reason === "unknown") return "unknown";
  return availability.accepting ? "accepting" : "paused";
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
