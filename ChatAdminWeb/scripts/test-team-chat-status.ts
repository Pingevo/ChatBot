import assert from "node:assert/strict";

async function main() {
  const presentation = await import("../src/components/team/chatStatusPresentation");
  const { ITIME_TEAM_DEPARTMENTS } = await import("../src/lib/teamDepartments");
  assert.deepEqual([...ITIME_TEAM_DEPARTMENTS], ["Customer Service", "Technical Service", "Sale Support"]);
  const row = {
    admin_id: "admin-1",
    name: "Admin One",
    username: "admin.one",
    role: "admin",
    is_online: true,
    current_state: "paused" as const,
    current_since: null,
    accepting_ms: 20 * 60 * 60_000 + 5 * 60_000,
    paused_ms: 35 * 60_000,
    accepting_sessions: 2,
    paused_sessions: 1,
  };
  assert.deepEqual(presentation.presentChatStatus(row), {
    onlineLabel: "ออนไลน์",
    acceptanceLabel: "พักรับแชท",
    acceptingDuration: "20 ชม. 5 นาที",
    pausedDuration: "35 นาที",
  }, "login presence must stay independent from acceptance and returned durations must be readable");
  const unknown = presentation.presentChatStatus({ ...row, is_online: false, current_state: "unknown" });
  assert.equal(unknown.onlineLabel, "ออฟไลน์");
  assert.equal(unknown.acceptanceLabel, "ไม่ทราบสถานะ");

  const calendar = await import("../src/components/team/LeaveCalendar");
  const leaves = calendar.buildScheduleLeaves([{ admin_id: "itime:cs-1", name: "CS", email: "cs@example.com" }], [
    { user_id: "cs-1", emp_id: "1", email: "cs@example.com", name: "CS", nickname: "", department: "Customer Service", days: [{ date: "2026-12-03", status: "leave", shift: null, break: null, check_in: null, check_out: null, working: [], leave: { half: null, pending: true, items: [
      { leave_name: "ลากิจ", start: "2026-12-03 09:00", end: "2026-12-03 18:00", status: "pending", pending: true },
      { leave_name: "พักร้อน", start: "2026-12-03 09:00", end: "2026-12-03 18:00", status: "cancelled", pending: false },
    ] } }] },
  ]);
  assert.equal(leaves.length, 1, "cancelled leave must be hidden while pending leave remains visible");
  assert.match(leaves[0].note || "", /รออนุมัติ/);
  console.log("Team chat status presentation and Calendar leave filtering: passed");
}

void main();
