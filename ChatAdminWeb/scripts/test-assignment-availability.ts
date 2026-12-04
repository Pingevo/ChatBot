import assert from "node:assert/strict";
import type { ItimeUser } from "../src/backend/service/itimeScheduleService";

type Admin = {
  admin_id: string;
  email: string;
  role: string;
  active?: boolean;
  is_active_agent?: boolean;
  is_accepting_chats?: boolean;
  manual_chat_until?: Date;
  lunch_shift?: "12" | "13";
  ot_accepting_date?: string;
};

async function main() {
  process.env.ADMIN_JWT_SECRET = "test-only-secret-for-assignment-availability";
  process.env.CHATBOT_INTERNAL_SECRET = "test-only-internal-secret-for-assignment-availability";
  const assignment = await import("../src/backend/service/assignmentService");
  const handoff = await import("../src/backend/service/handoffService");
  const module = assignment as unknown as {
    selectAutoAssignableAdminIds?: (
      admins: Admin[], users: ItimeUser[], onlineIds: Set<string>, now: Date,
      context: { itimeEnabled: boolean; scheduleFresh: boolean; config: { business_hours_start: string; business_hours_end: string; ot_gap_minutes: number } },
    ) => string[];
    selectManualTransferAdminIds?: (
      admins: Admin[], users: ItimeUser[], onlineIds: Set<string>, now: Date,
      context: { itimeEnabled: boolean; scheduleFresh: boolean; config: { business_hours_start: string; business_hours_end: string; ot_gap_minutes: number } },
    ) => string[];
    filterAssignmentTeamIds?: (teamIds: string[], candidateIds: string[]) => string[];
  };
  assert.equal(typeof module.selectAutoAssignableAdminIds, "function", "auto assignment selector must be exported");
  assert.equal(typeof module.selectManualTransferAdminIds, "function", "manual transfer selector must be exported");
  assert.equal(typeof module.filterAssignmentTeamIds, "function", "team assignment filtering must be exported");

  const now = new Date("2026-12-02T10:00:00+07:00");
  const date = "2026-12-02";
  const from = Date.parse(`${date}T09:00:00+07:00`) / 1000;
  const to = Date.parse(`${date}T18:00:00+07:00`) / 1000;
  const users: ItimeUser[] = [
    { user_id: "u-cs", emp_id: "E1", email: "cs@itsr.co.th", name: "CS", nickname: "CS", department: "Customer Service", days: [{ date, status: "work", shift: null, break: null, leave: null, check_in: null, check_out: null, working: [{ from: `${date} 09:00`, to: `${date} 18:00`, from_unix: from, to_unix: to, kind: "shift" }] }] },
    { user_id: "u-sales", emp_id: "E2", email: "sales@itsr.co.th", name: "Sales", nickname: "Sales", department: "Sale Support", days: [{ date, status: "work", shift: null, break: null, leave: null, check_in: null, check_out: null, working: [{ from: `${date} 09:00`, to: `${date} 18:00`, from_unix: from, to_unix: to, kind: "shift" }] }] },
    { user_id: "u-tech", emp_id: "E3", email: "tech@itsr.co.th", name: "Tech", nickname: "Tech", department: "Technical Service", days: [{ date, status: "work", shift: null, break: null, leave: null, check_in: null, check_out: null, working: [{ from: `${date} 09:00`, to: `${date} 18:00`, from_unix: from, to_unix: to, kind: "shift" }] }] },
    { user_id: "u-offline", emp_id: "E4", email: "offline@itsr.co.th", name: "Offline", nickname: "Offline", department: "Customer Service", days: [{ date, status: "work", shift: null, break: null, leave: null, check_in: null, check_out: null, working: [{ from: `${date} 09:00`, to: `${date} 18:00`, from_unix: from, to_unix: to, kind: "shift" }] }] },
  ];
  const admins: Admin[] = [
    { admin_id: "cs", email: "cs@itsr.co.th", role: "admin", active: true },
    { admin_id: "sales", email: "sales@itsr.co.th", role: "admin", active: true },
    { admin_id: "tech", email: "tech@itsr.co.th", role: "admin", active: true },
    { admin_id: "offline", email: "offline@itsr.co.th", role: "admin", active: true },
    { admin_id: "paused", email: "cs@itsr.co.th", role: "admin", active: true, is_accepting_chats: false, manual_chat_until: new Date(now.getTime() + 3600000) },
    { admin_id: "disabled", email: "cs@itsr.co.th", role: "admin", active: false },
    { admin_id: "dev", email: "cs@itsr.co.th", role: "dev", active: true },
  ];
  const context = { itimeEnabled: true, scheduleFresh: true, config: { business_hours_start: "09:00", business_hours_end: "18:00", ot_gap_minutes: 30 } };
  assert.deepEqual(module.selectAutoAssignableAdminIds!(admins, users, new Set(["cs", "sales", "tech", "paused", "disabled", "dev"]), now, context), ["cs"]);
  assert.deepEqual(module.selectAutoAssignableAdminIds!(admins.slice(0, 1), users, new Set(["cs"]), now, { ...context, scheduleFresh: false }), ["cs"], "stale schedule should preserve manual acceptance for a known CS mapping");
  assert.deepEqual(module.selectAutoAssignableAdminIds!(admins.slice(0, 1), [], new Set(["cs"]), now, { ...context, scheduleFresh: false }), [], "unknown department must not enter the auto pool");
  assert.deepEqual(module.selectManualTransferAdminIds!(admins, users, new Set(["cs", "sales", "tech", "paused", "disabled", "dev"]), now, context), ["cs", "sales", "tech"], "manual list requires online and accepting admins across departments");
  assert.deepEqual(module.filterAssignmentTeamIds!([], ["cs", "other-cs"]), ["cs", "other-cs"], "unconfigured team should retain the existing all-eligible fallback");
  assert.deepEqual(module.filterAssignmentTeamIds!(["sales", "tech"], ["cs"]), [], "a configured non-CS team must not silently fall back to CS outside the team");
  assert.equal(handoff.handoffOutcomeHttpStatus({ state: "failed", error_code: "target_admin_unavailable" } as never), 422, "manual target eligibility rejection should be a non-retryable client response");

  console.log("Assignment availability: passed");
}

void main();
