import assert from "node:assert/strict";
import { bangkokDate, findItimeUser, getItimeSchedule, scheduleWorkingNow, type ItimeUser } from "../src/backend/service/itimeScheduleService";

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
assert.equal(scheduleWorkingNow(user, unix("18:30")), true);
assert.equal(scheduleWorkingNow(user, unix("20:30")), false);
// ลาครึ่งวันไม่รู้ครึ่ง (uncertain) — สเปกนับเป็นช่วงทำงานตามปกติ ไม่ตัดคนออก
assert.equal(scheduleWorkingNow({ ...user, days: [{ ...user.days[0], working: [{ ...user.days[0].working[0], uncertain: true }] }] }, unix("10:00")), true);
assert.equal(bangkokDate(new Date("2026-12-01T18:00:00Z")), day);
// จับคู่ admin ↔ iTime: username (อีเมลบริษัท) ก่อน, แล้วค่อย email (ส่วนตัว)
const corp = { ...user, username: "Corp@ITSR.Co.TH", email: "personal@gmail.com" };
assert.equal(findItimeUser([corp], " corp@itsr.co.th "), corp);
assert.equal(findItimeUser([corp], "personal@gmail.com"), corp);
assert.equal(findItimeUser([corp], "nobody@x"), undefined);
assert.equal(findItimeUser([], " corp@itsr.co.th "), undefined);

process.env.ITIME_SCHEDULE_TOKEN = "test-only";
let requests = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  requests++;
  const url = new URL(String(input));
  assert.equal(url.searchParams.get("department"), "Customer Service");
  assert.equal(init?.headers && (init.headers as Record<string, string>).Authorization, "Bearer test-only");
  return new Response(JSON.stringify({ success: true, date_from: day, date_to: day, generated_at: day, count: 1, users: [user] }));
}) as typeof fetch;
async function main() {
  const first = await getItimeSchedule(day, day);
  const second = await getItimeSchedule(day, day);
  assert.equal(first?.data.users[0].emp_id, "E1");
  assert.equal(second?.data.users[0].emp_id, "E1");
  assert.equal(requests, 1);
  console.log("iTime schedule behavior: 17 assertions passed");
}
void main();
