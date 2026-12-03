import assert from "node:assert/strict";
import { bangkokDate, bangkokNextMidnight, findAdminForItimeUser, findItimeUser, getItimeSchedule, scheduleAvailabilityForAdmin, scheduleWorkingNow, type ItimeUser } from "../src/backend/service/itimeScheduleService";
import * as itimeScheduleModule from "../src/backend/service/itimeScheduleService";

interface ScheduleOptions {
  lunchShift?: "12" | "13";
  businessHoursStart?: string;
  businessHoursEnd?: string;
  otGapMinutes?: number;
  otOptInForDate?: string;
  manualAccepting?: boolean;
  manualChatUntil?: Date;
}

interface ScheduleDecision {
  accepting: boolean;
  reason: string;
  transitionAt?: number;
}

const scheduleAvailabilityAt = (itimeScheduleModule as unknown as {
  scheduleAvailabilityAt?: (user: ItimeUser, unix: number, options?: ScheduleOptions) => ScheduleDecision;
}).scheduleAvailabilityAt;
const acceptanceStateFromSchedule = (itimeScheduleModule as unknown as {
  acceptanceStateFromSchedule?: (availability: ScheduleDecision) => "accepting" | "paused" | "unknown";
}).acceptanceStateFromSchedule;
type ScheduleConfig = { business_hours_start: string; business_hours_end: string; ot_gap_minutes: number };
const validateScheduleConfig = (itimeScheduleModule as unknown as {
  validateScheduleConfig?: (current: ScheduleConfig, updates: Partial<ScheduleConfig>) =>
    | { ok: true; value: ScheduleConfig }
    | { ok: false; error: string };
}).validateScheduleConfig;

function availability(user: ItimeUser, at: number, options: ScheduleOptions = {}): ScheduleDecision {
  assert.equal(typeof scheduleAvailabilityAt, "function", "scheduleAvailabilityAt must be exported");
  return scheduleAvailabilityAt!(user, at, options);
}

const day = "2026-12-02";
const unix = (time: string) => Date.parse(`${day}T${time}:00+07:00`) / 1000;
const user: ItimeUser = {
  user_id: "u1", emp_id: "E1", email: "admin@itsr.co.th", name: "Admin", nickname: "A",
  days: [{ date: day, status: "work", shift: null,
    break: { from: `${day} 12:00`, to: `${day} 13:00`, from_unix: unix("12:00"), to_unix: unix("13:00") },
    leave: null, check_in: null, check_out: null,
    working: [
      { from: `${day} 09:00`, to: `${day} 18:00`, from_unix: unix("09:00"), to_unix: unix("18:00"), kind: "shift" },
      { from: `${day} 18:00`, to: `${day} 20:30`, from_unix: unix("18:00"), to_unix: unix("20:30"), kind: "ot", pending: true },
    ],
  }],
};
assert.equal(scheduleWorkingNow(user, unix("08:59")), false);
assert.equal(scheduleWorkingNow(user, unix("09:00")), true);
assert.equal(scheduleWorkingNow(user, unix("12:30")), false);
assert.equal(scheduleWorkingNow(user, unix("12:30"), "13"), true);
assert.equal(scheduleWorkingNow(user, unix("13:30"), "13"), false);
assert.equal(scheduleWorkingNow(user, unix("18:10")), false);
assert.equal(scheduleWorkingNow(user, unix("18:30")), false);
assert.equal(scheduleWorkingNow(user, unix("20:30")), false);
// ลาครึ่งวันไม่รู้ครึ่ง (uncertain) — สเปกนับเป็นช่วงทำงานตามปกติ ไม่ตัดคนออก
assert.equal(scheduleWorkingNow({ ...user, days: [{ ...user.days[0], working: [{ ...user.days[0].working[0], uncertain: true }] }] }, unix("10:00")), true);
const leaveUser = (status: string, pending: boolean, start = `${day} 09:00`, end = `${day} 11:00`): ItimeUser => ({
  ...user,
  days: [{
    ...user.days[0],
    leave: { half: "morning", pending, items: [{ leave_name: "ลาครึ่งวัน", start, end, status, pending }] },
  }],
});
assert.deepEqual(availability(leaveUser("wait_approve", true), unix("10:00")), {
  accepting: false, reason: "leave", transitionAt: unix("11:00"),
});
assert.equal(availability(leaveUser("not_approve", false), unix("10:00")).accepting, false);
assert.equal(availability(leaveUser("cancelled", false), unix("10:00")).accepting, true);
assert.equal(availability(user, unix("10:00")).accepting, true);
assert.equal(availability(user, unix("12:30"), { lunchShift: "13" }).accepting, true);
assert.equal(availability(user, unix("13:30"), { lunchShift: "13" }).reason, "lunch");
assert.equal(availability(user, unix("18:29")).reason, "ot_gap");
assert.equal(availability(user, unix("18:30")).reason, "ot_closed");
assert.deepEqual(availability(user, unix("18:39"), { businessHoursEnd: "18:00", otGapMinutes: 40 }), {
  accepting: false, reason: "ot_gap", transitionAt: unix("18:40"),
});
assert.equal(availability(user, unix("18:40"), { businessHoursEnd: "18:00", otGapMinutes: 40 }).reason, "ot_closed");
assert.equal(availability(user, unix("18:40"), { businessHoursEnd: "18:00", otGapMinutes: 40, otOptInForDate: day }).accepting, true);
assert.equal(availability(user, unix("10:00"), { manualAccepting: false, manualChatUntil: new Date(unix("12:00") * 1000) }).reason, "manual_pause");
assert.equal(availability(leaveUser("wait_approve", true), unix("10:00"), { manualAccepting: true, manualChatUntil: new Date(unix("12:00") * 1000) }).reason, "leave");
assert.equal(availability(user, unix("18:40"), { manualAccepting: true, manualChatUntil: new Date(unix("20:00") * 1000), businessHoursEnd: "18:00", otGapMinutes: 40 }).reason, "ot_closed");
assert.equal(typeof validateScheduleConfig, "function", "validateScheduleConfig must be exported");
const currentConfig = { business_hours_start: "09:00", business_hours_end: "18:00", ot_gap_minutes: 30 };
assert.deepEqual(validateScheduleConfig!(currentConfig, { business_hours_start: "08:30" }), {
  ok: true, value: { business_hours_start: "08:30", business_hours_end: "18:00", ot_gap_minutes: 30 },
});
assert.equal(validateScheduleConfig!(currentConfig, { business_hours_start: "25:00" }).ok, false);
assert.equal(validateScheduleConfig!(currentConfig, { business_hours_start: "18:00", business_hours_end: "18:00" }).ok, false);
assert.equal(validateScheduleConfig!(currentConfig, { business_hours_end: "08:00" }).ok, false);
assert.equal(validateScheduleConfig!(currentConfig, { ot_gap_minutes: -1 }).ok, false);
assert.equal(validateScheduleConfig!(currentConfig, { ot_gap_minutes: 30.5 }).ok, false);
const departmentUser = { ...user, department: "Customer Service" };
assert.equal(typeof acceptanceStateFromSchedule, "function", "team status must project the shared schedule decision, including unknown");
assert.deepEqual(scheduleAvailabilityForAdmin({ email: user.email, is_accepting_chats: true }, departmentUser, unix("10:00"), currentConfig), {
  accepting: true, reason: "working", transitionAt: unix("12:00"),
});
assert.equal(scheduleAvailabilityForAdmin({ email: user.email, ot_accepting_date: day }, departmentUser, unix("18:40"), currentConfig).accepting, true);
assert.equal(acceptanceStateFromSchedule!(scheduleAvailabilityForAdmin({ email: user.email, ot_accepting_date: day }, departmentUser, unix("18:40"), { ...currentConfig, ot_gap_minutes: 40 })), "accepting");
assert.equal(acceptanceStateFromSchedule!(scheduleAvailabilityForAdmin({ email: user.email, ot_accepting_date: day }, departmentUser, unix("18:20"), { ...currentConfig, ot_gap_minutes: 40 })), "paused");
assert.equal(acceptanceStateFromSchedule!({ accepting: false, reason: "unknown" }), "unknown");
assert.equal(scheduleAvailabilityForAdmin({ email: user.email }, departmentUser, unix("18:40"), currentConfig).reason, "ot_closed");
assert.equal(scheduleAvailabilityForAdmin({ email: user.email, is_accepting_chats: false, manual_chat_until: new Date(unix("11:00") * 1000) }, departmentUser, unix("10:00"), currentConfig).reason, "manual_pause");
assert.deepEqual(scheduleAvailabilityForAdmin({ email: "unknown@itsr.co.th", is_accepting_chats: false }, undefined, unix("10:00"), currentConfig), {
  accepting: false, reason: "unknown",
});
assert.equal(bangkokDate(new Date("2026-12-01T18:00:00Z")), day);
// จับคู่ admin ↔ iTime: username (อีเมลบริษัท) ก่อน, แล้วค่อย email (ส่วนตัว)
const corp = { ...user, username: "Corp@ITSR.Co.TH", email: "personal@gmail.com" };
assert.equal(findItimeUser([corp], " corp@itsr.co.th "), corp);
assert.equal(findItimeUser([corp], "personal@gmail.com"), corp);
assert.equal(findItimeUser([corp], "nobody@x"), undefined);
assert.equal(findItimeUser([], " corp@itsr.co.th "), undefined);
const localAdmin = { admin_id: "admin-1", email: "owner@gmail.com", username: "Admin Owner" };
const mappedUser = { ...corp, username: "Corp@ITSR.Co.TH", email: "owner@gmail.com" };
assert.equal(findAdminForItimeUser([{ admin_id: "wrong", email: "owner@gmail.com" }, { ...localAdmin, email: "other@gmail.com", username: "corp@itsr.co.th" }], mappedUser)?.admin_id, "admin-1");
assert.equal(findAdminForItimeUser([localAdmin], mappedUser), localAdmin);
assert.equal(findAdminForItimeUser([], mappedUser), undefined);
assert.equal(bangkokNextMidnight(new Date("2026-12-02T08:15:00+07:00")).toISOString(), "2026-12-02T17:00:00.000Z");
assert.equal(bangkokNextMidnight(new Date("2026-12-02T20:00:00+07:00")).toISOString(), "2026-12-02T17:00:00.000Z");

process.env.ITIME_SCHEDULE_TOKEN = "test-only";
let requests = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  requests++;
  const url = new URL(String(input));
  assert.deepEqual(url.searchParams.getAll("department"), ["Customer Service", "Technical Service", "Sale Support"]);
  assert.equal(init?.headers && (init.headers as Record<string, string>).Authorization, "Bearer test-only");
  return new Response(JSON.stringify({ success: true, date_from: day, date_to: day, generated_at: day, count: 1, users: [user] }));
}) as typeof fetch;
async function main() {
  const first = await getItimeSchedule(day, day);
  const second = await getItimeSchedule(day, day);
  assert.equal(first?.data.users[0].emp_id, "E1");
  assert.equal(second?.data.users[0].emp_id, "E1");
  assert.equal(requests, 1);
  console.log("iTime schedule behavior: passed");
}
void main();
