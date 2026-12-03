import assert from "node:assert/strict";

type Session = {
  admin_id: string;
  state: "accepting" | "paused";
  started_at: Date;
  ended_at?: Date;
};

async function main() {
  process.env.ADMIN_JWT_SECRET = "test-only-secret-for-chat-accept-periods";
  process.env.CHATBOT_INTERNAL_SECRET = "test-only-internal-secret-for-periods";
  const service = await import("../src/backend/service/chatAcceptService");
  const module = service as unknown as {
    aggregateSessionPeriodStats?: (adminIds: string[], sessions: Session[], start: Date, end: Date, asOf: Date) =>
      Record<string, { accepting_ms: number; paused_ms: number; accepting_sessions: number; paused_sessions: number }>;
    getBangkokPeriodBounds?: (
      period: "day" | "month" | "year" | "range",
      input: { date?: string; from?: string; to?: string },
      now: Date,
    ) => { start: Date; end: Date };
    resolveEffectiveSessionTransition?: (
      current: Session | null,
      state: "accepting" | "paused",
      reason: string,
      effectiveAt: Date,
      actor?: { source: "manual" | "dev" | "schedule"; actorId?: string },
    ) => { changed: boolean; close?: { ended_at: Date; duration_ms: number }; next?: { state: "accepting" | "paused"; reason: string; started_at: Date; source: string; actor_id?: string } };
  };
  assert.equal(typeof module.aggregateSessionPeriodStats, "function", "aggregateSessionPeriodStats must be exported");
  assert.equal(typeof module.getBangkokPeriodBounds, "function", "getBangkokPeriodBounds must be exported");
  assert.equal(typeof module.resolveEffectiveSessionTransition, "function", "resolveEffectiveSessionTransition must be exported");

  const stat = (sessions: Session[], start: string, end: string, asOf: string) =>
    module.aggregateSessionPeriodStats!(["a"], sessions, new Date(start), new Date(end), new Date(asOf)).a;
  const instant = (value: string) => new Date(value);

  const fiveMinutes = stat([
    { admin_id: "a", state: "accepting", started_at: instant("2026-12-02T09:00:00+07:00"), ended_at: instant("2026-12-02T09:05:00+07:00") },
  ], "2026-12-02T00:00:00+07:00", "2026-12-03T00:00:00+07:00", "2026-12-03T00:00:00+07:00");
  assert.equal(fiveMinutes?.accepting_ms, 5 * 60_000);
  assert.equal(fiveMinutes?.accepting_sessions, 1);

  const overnight = stat([
    { admin_id: "a", state: "paused", started_at: instant("2026-12-02T22:00:00+07:00"), ended_at: instant("2026-12-03T02:00:00+07:00") },
  ], "2026-12-03T00:00:00+07:00", "2026-12-04T00:00:00+07:00", "2026-12-04T00:00:00+07:00");
  assert.equal(overnight?.paused_ms, 2 * 60 * 60_000);

  const userExample = stat([
    { admin_id: "a", state: "accepting", started_at: instant("2026-12-02T23:55:00+07:00"), ended_at: instant("2026-12-03T00:00:00+07:00") },
    { admin_id: "a", state: "accepting", started_at: instant("2026-12-03T00:00:00+07:00"), ended_at: instant("2026-12-03T20:00:00+07:00") },
  ], "2026-12-02T00:00:00+07:00", "2026-12-04T00:00:00+07:00", "2026-12-04T00:00:00+07:00");
  assert.equal(userExample?.accepting_ms, 20 * 60 * 60_000 + 5 * 60_000);

  const openSession = stat([
    { admin_id: "a", state: "accepting", started_at: instant("2026-12-03T00:00:00+07:00") },
  ], "2026-12-03T00:00:00+07:00", "2026-12-04T00:00:00+07:00", "2026-12-03T01:00:00+07:00");
  assert.equal(openSession?.accepting_ms, 60 * 60_000);

  const monthBounds = module.getBangkokPeriodBounds!("month", { date: "2026-02" }, instant("2026-02-15T12:00:00+07:00"));
  assert.equal(monthBounds.start.toISOString(), "2026-01-31T17:00:00.000Z");
  assert.equal(monthBounds.end.toISOString(), "2026-02-28T17:00:00.000Z");
  const monthBoundary = stat([
    { admin_id: "a", state: "accepting", started_at: instant("2026-01-31T23:00:00+07:00"), ended_at: instant("2026-02-01T01:00:00+07:00") },
  ], monthBounds.start.toISOString(), monthBounds.end.toISOString(), "2026-03-01T00:00:00+07:00");
  assert.equal(monthBoundary?.accepting_ms, 60 * 60_000);

  const yearBounds = module.getBangkokPeriodBounds!("year", { date: "2027" }, instant("2027-06-15T12:00:00+07:00"));
  assert.equal(yearBounds.start.toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(yearBounds.end.toISOString(), "2027-12-31T17:00:00.000Z");
  const yearBoundary = stat([
    { admin_id: "a", state: "accepting", started_at: instant("2026-12-31T23:00:00+07:00"), ended_at: instant("2027-01-01T01:00:00+07:00") },
  ], yearBounds.start.toISOString(), yearBounds.end.toISOString(), "2028-01-01T00:00:00+07:00");
  assert.equal(yearBoundary?.accepting_ms, 60 * 60_000);

  const dayBounds = module.getBangkokPeriodBounds!("day", { date: "2026-12-02" }, instant("2026-12-03T02:00:00+07:00"));
  assert.equal(dayBounds.start.toISOString(), "2026-12-01T17:00:00.000Z");
  assert.equal(dayBounds.end.toISOString(), "2026-12-02T17:00:00.000Z");
  const rangeBounds = module.getBangkokPeriodBounds!("range", { from: "2026-12-02", to: "2026-12-03" }, instant("2026-12-04T00:00:00+07:00"));
  assert.equal(rangeBounds.start.toISOString(), "2026-12-01T17:00:00.000Z");
  assert.equal(rangeBounds.end.toISOString(), "2026-12-03T17:00:00.000Z");

  const current = { admin_id: "a", state: "accepting" as const, started_at: instant("2026-12-03T09:00:00+07:00") };
  const unchanged = module.resolveEffectiveSessionTransition!(current, "accepting", "working", instant("2026-12-03T10:00:00+07:00"), { source: "schedule" });
  assert.deepEqual(unchanged, { changed: false });
  const changed = module.resolveEffectiveSessionTransition!(current, "paused", "lunch", instant("2026-12-03T12:00:00+07:00"), { source: "schedule" });
  assert.equal(changed.changed, true);
  assert.equal(changed.close?.ended_at.toISOString(), "2026-12-03T05:00:00.000Z");
  assert.equal(changed.close?.duration_ms, 3 * 60 * 60_000);
  assert.deepEqual(changed.next, {
    state: "paused", reason: "lunch", started_at: instant("2026-12-03T12:00:00+07:00"), source: "schedule",
  });

  console.log("Chat accept period accounting: passed");
}

void main();
