import assert from "node:assert/strict";

async function main() {
  process.env.ADMIN_JWT_SECRET = "test-only-secret-for-session-presence-behavior";
  process.env.CHATBOT_INTERNAL_SECRET = "test-only-internal-secret-for-session-presence";
  const authModule = await import("../src/backend/service/authService");
  const onlineAdminIdsFromSessions = (authModule as unknown as {
    onlineAdminIdsFromSessions?: (
      adminIds: string[],
      sessions: { admin_id: string; expires_at: Date; revoked?: boolean }[],
      now: Date,
    ) => Set<string>;
  }).onlineAdminIdsFromSessions;
  assert.equal(typeof onlineAdminIdsFromSessions, "function", "onlineAdminIdsFromSessions must be exported");

  const now = new Date("2026-12-03T03:00:00.000Z");
  const ids = onlineAdminIdsFromSessions!(["active", "expired", "revoked", "multi", "none"], [
    { admin_id: "active", expires_at: new Date("2026-12-03T03:00:01.000Z") },
    { admin_id: "expired", expires_at: new Date("2026-12-03T02:59:59.000Z") },
    { admin_id: "revoked", expires_at: new Date("2026-12-03T04:00:00.000Z"), revoked: true },
    { admin_id: "multi", expires_at: new Date("2026-12-03T02:59:00.000Z") },
    { admin_id: "multi", expires_at: new Date("2026-12-03T04:00:00.000Z"), revoked: false },
    { admin_id: "not-requested", expires_at: new Date("2026-12-03T04:00:00.000Z") },
    { admin_id: "at-expiry", expires_at: now },
  ], now);

  assert.deepEqual([...ids].sort(), ["active", "multi"]);
  console.log("Admin session presence: passed");
}

void main();
