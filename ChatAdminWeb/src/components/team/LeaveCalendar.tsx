"use client";

// LeaveCalendar — ปฏิทินวันลาของทีม (view-only)
// 2 มุมมอง: roster (คน×วัน ทั้งแผนก) และ month calendar (chip ชื่อคนที่ลาในแต่ละวัน)
// รองรับลาเต็มวันและลาบางช่วงเวลา (startTime/endTime) — คนลา = ปิดรับงาน handoff เฉพาะช่วงนั้น
// อ่านตาราง iTime ผ่าน API ฝั่ง server
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/apiClient";
import type { ItimeUser } from "@/backend/service/itimeScheduleService";
import { CalendarDays, ChevronLeft, ChevronRight, LayoutGrid, Rows3, Clock, CircleSlash } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ITIME_TEAM_DEPARTMENTS, type ItimeTeamDepartment } from "@/lib/teamDepartments";

export type LeaveType = "sick" | "personal" | "vacation" | "holiday" | "leave";

export interface LeaveRecord {
  adminId: string;
  startDate: string; // ISO yyyy-mm-dd (inclusive)
  endDate: string;
  type: LeaveType;
  /** ลาบางช่วงเวลา — ถ้าไม่ใส่ = ลาเต็มวัน */
  startTime?: string; // "HH:mm"
  endTime?: string;   // "HH:mm"
  note?: string;
}

export interface LeaveCalendarAgent {
  admin_id: string;
  name: string;
  email: string;
  lunch_shift?: "12" | "13";
  department?: string;
}

type CalendarItimeUser = ItimeUser & { chat_admin_id?: string };
type CalendarDepartmentFilter = "all" | ItimeTeamDepartment;

/** สถานะรับงานของ admin ณ เวลาหนึ่ง — off=ลาเต็มวัน, partial=อยู่ในช่วงลา (หรือมีลาบางช่วงวันนี้), working=รับงานได้ */
export type LeaveStatusNow =
  | { status: "off"; record: LeaveRecord }
  | { status: "partial"; record: LeaveRecord; window: string }
  | { status: "working"; record?: LeaveRecord };

export function leaveStatusNow(leaves: LeaveRecord[], adminId: string, now: Date): LeaveStatusNow {
  const key = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const rec = leaves.find((l) => l.adminId === adminId && key >= l.startDate && key <= l.endDate);
  if (!rec) return { status: "working" };
  if (!rec.startTime || !rec.endTime) return { status: "off", record: rec };
  const cur = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  const inWindow = cur >= rec.startTime && cur < rec.endTime;
  return inWindow
    ? { status: "partial", record: rec, window: `${rec.startTime}–${rec.endTime}` }
    : { status: "working", record: rec };
}

const DEFAULT_BUSINESS_HOURS = { start: "09:00", end: "18:00", ot_gap_minutes: 30 };
const WORKING_DAYS = [0, 1, 2, 3, 4, 5, 6]; // 0=อาทิตย์ …สีพื้นรายวัน; ตารางจริงแสดงในแต่ละช่อง

function addClockMinutes(value: string, minutes: number): string {
  const [hour, minute] = value.split(":").map(Number);
  const total = (hour * 60 + minute + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

const TYPE_HEX: Record<LeaveType, string> = {
  sick: "#f43f5e",
  personal: "#f59e0b",
  vacation: "#0ea5e9",
  holiday: "#10b981",
  leave: "#f59e0b",
};
const LEAVE_META: Record<LeaveType, { label: string; hex: string; chip: string; dot: string }> = {
  sick: { label: "ลาป่วย", hex: TYPE_HEX.sick, chip: "bg-rose-500/10 text-rose-700 ring-rose-500/25", dot: "bg-rose-500" },
  personal: { label: "ลากิจ", hex: TYPE_HEX.personal, chip: "bg-amber-400/10 text-amber-700 ring-amber-500/25", dot: "bg-amber-400" },
  vacation: { label: "พักร้อน", hex: TYPE_HEX.vacation, chip: "bg-sky-500/10 text-sky-700 ring-sky-500/25", dot: "bg-sky-500" },
  holiday: { label: "วันหยุด", hex: TYPE_HEX.holiday, chip: "bg-emerald-500/10 text-emerald-700 ring-emerald-500/25", dot: "bg-emerald-500" },
  leave: { label: "ลา", hex: TYPE_HEX.leave, chip: "bg-amber-400/10 text-amber-700 ring-amber-500/25", dot: "bg-amber-400" },
};

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const THAI_DAYS_SHORT = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];

function dateKey(y: number, m: number, d: number) {
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function daysInMonth(y: number, m: number) {
  return new Date(y, m + 1, 0).getDate();
}
function isPartial(l: LeaveRecord) {
  return !!(l.startTime && l.endTime);
}
function leaveOn(leaves: LeaveRecord[], adminId: string, key: string): LeaveRecord | undefined {
  return leaves.find((l) => l.adminId === adminId && key >= l.startDate && key <= l.endDate);
}
/** สีประจำตัว agent (header chip) — หมุนตาม index */
const AGENT_COLORS = ["#0ea5e9", "#f43f5e", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316"];

/** แปลงใบลาจากตาราง iTime ตามบัญชีอีเมลของแอดมิน */
export function buildScheduleLeaves(agents: LeaveCalendarAgent[], users: CalendarItimeUser[]): LeaveRecord[] {
  const byEmail = new Map(agents.filter((agent) => agent.email?.trim()).map((agent) => [agent.email.trim().toLowerCase(), agent.admin_id]));
  const ids = new Set(agents.map((agent) => agent.admin_id));
  return users.flatMap((user) => user.days.flatMap((day) => {
    const adminId = (user.chat_admin_id && ids.has(user.chat_admin_id) ? user.chat_admin_id : undefined)
      || byEmail.get((user.email || "").trim().toLowerCase())
      || (ids.has(`itime:${user.user_id}`) ? `itime:${user.user_id}` : undefined);
    if (!adminId || !day.leave) return [];
    return day.leave.items.filter((item) => item.status.toLowerCase() !== "cancelled").map((item) => ({
      adminId, startDate: day.date, endDate: day.date,
      type: "leave" as const,
      startTime: day.leave?.half && day.leave.half !== "unknown" && item.start.startsWith(day.date) ? item.start.slice(11, 16) : undefined,
      endTime: day.leave?.half && day.leave.half !== "unknown" && item.end.startsWith(day.date) ? item.end.slice(11, 16) : undefined,
      note: `${item.leave_name} · ${item.pending ? "รออนุมัติ" : "อนุมัติแล้ว"}${day.leave?.half === "unknown" ? " · ไม่ทราบครึ่งวัน" : ""}`,
    }));
  }));
}

export function LeaveCalendar({ agents }: { agents: LeaveCalendarAgent[] }) {
  const now = new Date();
  const bangkokToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [todayYear, todayMonth] = bangkokToday.split("-").map(Number);
  const [cursor, setCursor] = useState({ y: todayYear, m: todayMonth - 1 });
  const [mode, setMode] = useState<"roster" | "month">("roster");
  const [departmentFilter, setDepartmentFilter] = useState<CalendarDepartmentFilter>("all");
  const todayKey = bangkokToday;
  const [users, setUsers] = useState<CalendarItimeUser[]>([]);
  const [businessHours, setBusinessHours] = useState(DEFAULT_BUSINESS_HOURS);
  const [scheduleError, setScheduleError] = useState(false);
  const [loadedAt, setLoadedAt] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const month = `${cursor.y}-${String(cursor.m + 1).padStart(2, "0")}`;
        const response = await api().get<{ users: CalendarItimeUser[]; loaded_at: string; stale?: boolean; business_hours?: typeof DEFAULT_BUSINESS_HOURS }>("/team/schedule", { params: { month } });
        if (active) {
          setUsers(response.data.users);
          setLoadedAt(response.data.loaded_at);
          setBusinessHours(response.data.business_hours || DEFAULT_BUSINESS_HOURS);
          setScheduleError(response.data.stale === true);
        }
      } catch { if (active) { setUsers([]); setScheduleError(true); } }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 5 * 60 * 1000);
    return () => { active = false; clearInterval(timer); };
  }, [cursor.y, cursor.m]);

  const calendarAgents = useMemo<LeaveCalendarAgent[]>(() => {
    const byAdminId = new Map(agents.map((agent) => [agent.admin_id, agent]));
    const byEmail = new Map(agents.filter((a) => a.email?.trim()).map((a) => [a.email.trim().toLowerCase(), a]));
    return users.map((u) => {
      const matched = (u.chat_admin_id ? byAdminId.get(u.chat_admin_id) : undefined)
        || (u.email?.trim() ? byEmail.get(u.email.trim().toLowerCase()) : undefined);
      return {
        ...(matched || { admin_id: u.chat_admin_id || `itime:${u.user_id}`, name: u.name, email: u.email }),
        department: u.department,
      };
    });
  }, [agents, users]);
  const visibleCalendarAgents = useMemo(
    () => departmentFilter === "all" ? calendarAgents : calendarAgents.filter((agent) => agent.department === departmentFilter),
    [calendarAgents, departmentFilter],
  );
  const visibleUsers = useMemo(
    () => departmentFilter === "all" ? users : users.filter((user) => user.department === departmentFilter),
    [departmentFilter, users],
  );
  const usersByEmail = useMemo(() => new Map(users.filter((u) => u.email?.trim()).map((u) => [u.email.trim().toLowerCase(), u])), [users]);
  const usersById = useMemo(() => new Map(users.map((u) => [`itime:${u.user_id}`, u])), [users]);
  const usersByAdminId = useMemo(() => new Map(users.filter((u) => u.chat_admin_id).map((u) => [u.chat_admin_id!, u])), [users]);
  const leaves = useMemo(() => buildScheduleLeaves(visibleCalendarAgents, users), [visibleCalendarAgents, users]);

  const dim = daysInMonth(cursor.y, cursor.m);
  const days = Array.from({ length: dim }, (_, i) => i + 1);
  const firstWeekday = new Date(cursor.y, cursor.m, 1).getDay();

  const shift = (n: number) =>
    setCursor((c) => { const d = new Date(c.y, c.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const reset = () => setCursor({ y: todayYear, m: todayMonth - 1 });

  const statuses = useMemo(() => {
    const map = new Map<string, LeaveStatusNow>();
    for (const a of visibleCalendarAgents) map.set(a.admin_id, leaveStatusNow(leaves, a.admin_id, now));
    return map;
  }, [leaves, now, visibleCalendarAgents]);
  const offCount = [...statuses.values()].filter((s) => s.status !== "working").length;
  const scheduledToday = visibleUsers.filter((u) => u.days.some((day) => day.date === todayKey && day.working.length > 0)).length;
  const departmentsInSummary: readonly ItimeTeamDepartment[] = departmentFilter === "all" ? ITIME_TEAM_DEPARTMENTS : [departmentFilter];
  const departmentCounts = new Map(departmentsInSummary.map((department) => [
    department,
    users.filter((u) => u.department === department).length,
  ]));

  const periodLabel = `${THAI_MONTHS[cursor.m]} ${cursor.y + 543}`;

  return (
    // สูงเท่าพื้นที่จอที่เหลือหลัง header+tabs → body หลักไม่ scroll เลื่อนอยู่ใน card เท่านั้น
    <Card className="overflow-hidden flex flex-col" style={{ height: "calc(100dvh - 250px)" }}>
      {/* header */}
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-border shrink-0">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <div>
            <div className="flex items-center gap-2">
              <CalendarDays size={16} className="text-brand" />
              <h2 className="text-base font-bold text-text tracking-tight">{periodLabel}</h2>
            </div>
            <div className="flex items-center gap-3 mt-1 text-[11px] text-text-muted">
              {scheduleError && <span className="text-error">ใช้ข้อมูล iTime ล่าสุดที่มี · กำลังรออัปเดต</span>}
              {loadedAt && !scheduleError && <span>อัปเดต {new Date(loadedAt).toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" })}</span>}
              <span className="flex items-center gap-1"><Clock size={11} /> เวลาปกติ {businessHours.start}–{businessHours.end}{businessHours.ot_gap_minutes > 0 ? ` · พักก่อน OT ${businessHours.end}–${addClockMinutes(businessHours.end, businessHours.ot_gap_minutes)}` : ""}{cursor.y === todayYear && cursor.m === todayMonth - 1 ? ` · วันนี้มีตาราง ${scheduledToday} คน` : ""}</span>
              {offCount > 0 && <span className="flex items-center gap-1 text-error font-medium"><CircleSlash size={11} /> วันนี้ลา {offCount} คน</span>}
              <span className="hidden sm:inline text-text-subtle">{departmentsInSummary.map((department) => `${department} ${departmentCounts.get(department) || 0}`).join(" · ")}</span>
              <span className="hidden md:inline text-text-subtle">{leaves.length} รายการลาในช่วงนี้</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <label className="flex items-center gap-1.5 text-[11px] text-text-muted">
              <span>แผนก</span>
              <select
                aria-label="แผนกที่แสดงในปฏิทิน"
                value={departmentFilter}
                onChange={(event) => setDepartmentFilter(event.target.value as CalendarDepartmentFilter)}
                className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-text"
              >
                <option value="all">ทั้งหมด</option>
                {ITIME_TEAM_DEPARTMENTS.map((department) => <option key={department} value={department}>{department}</option>)}
              </select>
            </label>
            <div className="flex items-center rounded-lg border border-border bg-surface-2/60 p-0.5">
              <button onClick={() => setMode("roster")} className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${mode === "roster" ? "bg-surface text-text shadow-sm" : "text-text-muted hover:text-text"}`}>
                <Rows3 size={12} /> ทั้งแผนก
              </button>
              <button onClick={() => setMode("month")} className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${mode === "month" ? "bg-surface text-text shadow-sm" : "text-text-muted hover:text-text"}`}>
                <LayoutGrid size={12} /> ปฏิทิน
              </button>
            </div>
            <div className="flex items-center rounded-lg border border-border bg-surface">
              <button onClick={() => shift(-1)} className="px-2 py-1.5 text-text-muted hover:text-text transition-colors" aria-label="ช่วงก่อน"><ChevronLeft size={15} /></button>
              <button onClick={reset} className="px-2.5 py-1.5 text-[11px] font-medium text-text-muted hover:text-text border-x border-border transition-colors">เดือนนี้</button>
              <button onClick={() => shift(1)} className="px-2 py-1.5 text-text-muted hover:text-text transition-colors" aria-label="ช่วงถัดไป"><ChevronRight size={15} /></button>
            </div>
          </div>
        </div>
        {/* legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2.5 text-[10.5px] text-text-muted">
          {Object.entries(LEAVE_META).map(([k, v]) => (
            <span key={k} className="flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${v.dot}`} />{v.label}</span>
          ))}
          <span className="text-text-subtle">แถบที่มีเวลา = ลาบางช่วง ปิดรับงานเฉพาะช่วงนั้น</span>
        </div>
      </div>

      {calendarAgents.length === 0 && scheduleError ? (
        <div className="p-10 text-center text-sm text-error">โหลดรายชื่อและตารางจาก iTime ไม่สำเร็จ</div>
      ) : calendarAgents.length === 0 ? (
        <div className="p-10 text-center text-sm text-text-muted">ยังไม่มี agent</div>
      ) : visibleCalendarAgents.length === 0 ? (
        <div className="p-10 text-center text-sm text-text-muted">ไม่มีรายชื่อในแผนกที่เลือก</div>
      ) : mode === "roster" ? (
        /* === Month roster: แถว=วันทั้งเดือน × คอลัมน์=คน + หมายเหตุ — เลื่อนแนวตั้ง header ติดบน === */
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full border-collapse text-xs" style={{ minWidth: 90 + visibleCalendarAgents.length * 140 + 200 }}>
            <thead>
              <tr className="border-b border-border">
                <th className="sticky left-0 top-0 z-30 bg-surface w-[64px] min-w-[64px] border-r border-border/60 shadow-[0_1px_0_0_var(--color-border)]" />
                {visibleCalendarAgents.map((a, i) => {
                  const st = statuses.get(a.admin_id);
                  const color = AGENT_COLORS[i % AGENT_COLORS.length];
                  return (
                    <th key={a.admin_id} className="sticky top-0 z-20 bg-surface px-1.5 py-2 align-top min-w-[130px] font-normal shadow-[0_1px_0_0_var(--color-border)]">
                      <div className="rounded-lg px-2.5 py-1.5 text-white text-[11px] font-semibold truncate shadow-sm" style={{ background: color }}>{a.name}</div>
                      {a.department && <div className="mt-1 text-[9px] text-text-subtle text-center truncate">{a.department}</div>}
                      {st && st.status !== "working" ? (
                        <div className="mt-1 text-[9px] font-medium text-error text-center leading-tight">
                          {st.status === "off" ? "ลา — ปิดรับงาน" : `ลา ${st.window} นี้`}
                        </div>
                      ) : st?.record ? (
                        <div className="mt-1 text-[9px] text-text-subtle text-center leading-tight">รับงานแล้ว</div>
                      ) : null}
                    </th>
                  );
                })}
                <th className="sticky top-0 z-20 bg-surface px-3 py-2 text-left text-[11px] font-medium text-text-muted min-w-[180px] shadow-[0_1px_0_0_var(--color-border)]">หมายเหตุ</th>
              </tr>
            </thead>
            <tbody>
              {days.map((dayNum) => {
                const d = new Date(cursor.y, cursor.m, dayNum);
                const key = dateKey(cursor.y, cursor.m, dayNum);
                const wd = d.getDay();
                const working = WORKING_DAYS.includes(wd);
                const isToday = key === todayKey;
                const dayLeaves = leaves.filter((l) => key >= l.startDate && key <= l.endDate);
                const notes = [...new Set(dayLeaves.map((l) => l.note).filter(Boolean))];
                return (
                  <tr key={key} className={`border-b border-border/50 last:border-0 ${isToday ? "bg-brand/5" : ""}`}>
                    <td className={`sticky left-0 z-10 px-2 py-2 align-top border-r border-border/60 ${isToday ? "bg-brand/10" : "bg-surface"}`}>
                      <div className={`text-[9px] font-semibold tracking-wider ${isToday ? "text-brand" : working ? "text-text-muted" : "text-text-subtle/50"}`}>{THAI_DAYS_SHORT[wd]}</div>
                      <div className={`text-lg font-bold leading-tight ${isToday ? "text-brand" : working ? "text-text" : "text-text-subtle/50"}`}>{d.getDate()}</div>
                    </td>
                    {visibleCalendarAgents.map((a) => {
                      const ls = dayLeaves.filter((l) => l.adminId === a.admin_id);
                      const scheduleDay = (usersByAdminId.get(a.admin_id) || usersById.get(a.admin_id) || usersByEmail.get((a.email || "").trim().toLowerCase()))?.days.find((entry) => entry.date === key);
                      return (
                        <td key={a.admin_id} className="px-1.5 py-1.5 align-top">
                          <div className="space-y-1 min-h-[40px]">
                            {scheduleDay && <div className="text-[10px] text-text-muted">
                              <div>{scheduleDay.status === "work" ? "ทำงาน" : scheduleDay.status === "half_leave" ? "ลาครึ่งวัน" : scheduleDay.status === "holiday" ? "วันหยุด" : scheduleDay.status === "no_schedule" ? "ไม่มีตาราง" : scheduleDay.status === "leave" ? "ลา" : scheduleDay.status}</div>
                              {scheduleDay.working.map((window, i) => <div key={i}>{window.kind === "ot" ? "OT " : "งาน "}{window.from.slice(11, 16)}–{window.to.slice(11, 16)}{window.pending ? " · รออนุมัติ" : ""}{window.uncertain ? " · ไม่ทราบครึ่งวัน" : ""}</div>)}
                              {a.lunch_shift ? <div>พัก {a.lunch_shift}:00–{a.lunch_shift === "12" ? "13" : "14"}:00</div> : scheduleDay.break && <div>พัก {scheduleDay.break.from.slice(11, 16)}–{scheduleDay.break.to.slice(11, 16)}</div>}
                              {scheduleDay.check_in && <div>เข้า {scheduleDay.check_in.str.slice(11, 16)}</div>}
                              {scheduleDay.check_out && <div>ออก {scheduleDay.check_out.str.slice(11, 16)}</div>}
                            </div>}
                            {ls.map((l, leaveIndex) => (
                              <div
                                key={`${l.adminId}-${l.startDate}-${leaveIndex}`}
                                title={`${LEAVE_META[l.type].label}${isPartial(l) ? ` ${l.startTime}–${l.endTime}` : " เต็มวัน"}${l.note ? ` · ${l.note}` : ""}`}
                                className="rounded-md px-2 py-1 text-[10px] font-semibold text-white leading-tight shadow-sm"
                                style={{ background: LEAVE_META[l.type].hex }}
                              >
                                {LEAVE_META[l.type].label}
                                {isPartial(l) && <span className="block font-normal opacity-90">{l.startTime}–{l.endTime}</span>}
                              </div>
                            ))}
                          </div>
                        </td>
                      );
                    })}
                    <td className="px-3 py-2 align-top text-[10.5px] text-text-muted leading-snug">
                      {notes.length ? notes.join(" · ") : <span className="text-text-subtle/50">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        /* === Month calendar: chip ชื่อคนที่ลาในแต่ละวัน — เลื่อนแนวตั้งใน card === */
        <div className="flex-1 min-h-0 p-3 sm:p-4 overflow-y-auto">
          <div className="grid grid-cols-7 gap-1.5">
            {THAI_DAYS_SHORT.map((d, i) => (
              <div key={i} className={`text-center text-[10.5px] font-semibold py-1 ${WORKING_DAYS.includes(i) ? "text-text-muted" : "text-text-subtle/50"}`}>{d}</div>
            ))}
            {Array.from({ length: firstWeekday }).map((_, i) => <div key={`pad-${i}`} />)}
            {days.map((d) => {
              const key = dateKey(cursor.y, cursor.m, d);
              const wd = new Date(cursor.y, cursor.m, d).getDay();
              const working = WORKING_DAYS.includes(wd);
              const onLeave = visibleCalendarAgents
                .map((a) => ({ a, l: leaveOn(leaves, a.admin_id, key) }))
                .filter((x) => x.l);
              const isToday = key === todayKey;
              return (
                <div key={d} className={`min-h-[92px] rounded-xl border p-1.5 transition-colors ${isToday ? "border-brand/60 bg-brand/5 shadow-[0_0_0_3px_var(--color-accent-soft)]" : working ? "border-border/70 bg-surface hover:border-border" : "border-border/40 bg-surface-2/40"}`}>
                  <div className={`w-5 h-5 mb-1 flex items-center justify-center rounded-full text-[11px] font-semibold ${isToday ? "bg-brand text-white" : working ? "text-text" : "text-text-subtle/50"}`}>{d}</div>
                  <div className="space-y-1">
                    {onLeave.slice(0, 3).map(({ a, l }) => (
                      <div key={a.admin_id} title={`${LEAVE_META[l!.type].label}${isPartial(l!) ? ` ${l!.startTime}–${l!.endTime}` : " เต็มวัน"}${l!.note ? ` · ${l!.note}` : ""}`}
                        className={`flex items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset ${LEAVE_META[l!.type].chip}`}>
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${LEAVE_META[l!.type].dot}`} />
                        <span className="truncate">{a.name}{isPartial(l!) ? ` ${l!.startTime}–${l!.endTime}` : ""}</span>
                      </div>
                    ))}
                    {onLeave.length > 3 && <div className="text-[9px] text-text-subtle px-1">+{onLeave.length - 3} อีก</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}
