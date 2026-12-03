import assert from "node:assert/strict";

async function main() {
  process.env.ADMIN_JWT_SECRET = "test-only-secret-for-availability-controls";
  process.env.CHATBOT_INTERNAL_SECRET = "test-only-internal-secret-for-availability-controls";
  const [{ canManageAvailability }, { buildAvailabilityAuditEvent }, { isLunchShift }] = await Promise.all([
    import("../src/backend/middleware/authorize"),
    import("../src/backend/service/adminLogService"),
    import("../src/backend/service/itimeScheduleService"),
  ]);
  assert.equal(typeof canManageAvailability, "function", "availability management policy must be exported");
  assert.equal(typeof buildAvailabilityAuditEvent, "function", "availability audit event builder must be exported");
  assert.equal(typeof isLunchShift, "function", "lunch shift validation must be exported");

  const admin = { admin_id: "admin-1", role: "admin" };
  const otherAdmin = { admin_id: "admin-2", role: "admin" };
  const dev = { admin_id: "dev-1", role: "dev" };
  const superadmin = { admin_id: "root-1", role: "superadmin" };
  assert.equal(canManageAvailability(admin, admin), true, "admins may update their own availability");
  assert.equal(canManageAvailability(dev, otherAdmin), true, "Dev may update a target admin");
  assert.equal(canManageAvailability(superadmin, otherAdmin), true, "Superadmin may update a target admin");
  assert.equal(canManageAvailability(admin, otherAdmin), false, "admins may not update another admin");
  assert.equal(canManageAvailability(dev, { admin_id: "dev-2", role: "dev" }), false, "Dev cannot update another Dev account");

  assert.equal(isLunchShift("12"), true);
  assert.equal(isLunchShift("13"), true);
  assert.equal(isLunchShift("11"), false);
  assert.equal(isLunchShift(12), false);

  const audit = buildAvailabilityAuditEvent({
    actorId: "dev-1",
    actorRole: "dev",
    targetAdminId: "admin-2",
    oldValues: { accepting: true, lunch_shift: "12", ot_accepting_date: null },
    newValues: { accepting: false, lunch_shift: "13", ot_accepting_date: "2026-12-03" },
    requestId: "request-123",
  });
  assert.equal(audit.action_type, "chat_accept.availability_update");
  assert.equal(audit.actor, "dev-1");
  assert.equal(audit.target_admin_id, "admin-2");
  assert.deepEqual(audit.metadata, {
    actor_role: "dev",
    old_values: { accepting: true, lunch_shift: "12", ot_accepting_date: null },
    new_values: { accepting: false, lunch_shift: "13", ot_accepting_date: "2026-12-03" },
    request_id: "request-123",
  });

  console.log("Team availability controls: passed");
}

void main();
