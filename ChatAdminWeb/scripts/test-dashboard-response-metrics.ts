import assert from "node:assert/strict";
import type { Collection, Document } from "mongodb";
import { computeResponseStats, responseRate } from "../src/backend/lib/responseStats";

async function main() {
  const start = new Date("2026-12-01T00:00:00Z");
  const messages = [
    { role: "user", created_timestamp: start },
    { role: "admin", delivery_status: "internal", created_timestamp: new Date(+start + 1000) },
    ...[600, 610, 620, 630].map((seconds) => ({
      role: "admin", actor: "a1", source: "admin", delivery_status: "sent",
      provider_message_id: "out-" + seconds, created_timestamp: new Date(+start + seconds * 1000),
    })),
  ].map((m) => ({ ...m, conversation_id: "c", platform: "shopee" }));
  const collection = {
    find(filter: Document) {
      return { project: () => ({ toArray: async () => messages.filter((m) =>
        (typeof filter.role === "string" ? filter.role === m.role : filter.role.$in.includes(m.role)) &&
        (!filter.$or || ("delivery_status" in m && m.delivery_status === "sent"))
      ) }) };
    },
  } as unknown as Collection<Document>;
  const stats = await computeResponseStats(collection, { start });
  assert.equal(stats.answeredTurns, 1);
  assert.equal(responseRate(stats.answeredTurns, stats.totalTurns), 100);
  assert.equal(stats.avgResponseSeconds, 600);
  assert.equal(stats.within10minTurns, 1);
  assert.equal(stats.within12hTurns, 1);
  assert.equal(responseRate(0, 0), null);
  const reviewedOperations = {
    find() {
      return { project: () => ({ toArray: async () => [
        { _id: "review", conversation_id: "c", updated_at: new Date(+start + 3000),
          attribution: { kind: "bot_reviewed", actor: "reviewer" }, provider_message_id: "reviewed-send" },
      ] }) };
    },
  } as unknown as Collection<Document>;
  const combined = await computeResponseStats(collection, { start, outboundOperations: reviewedOperations, includeChatRows: true });
  assert.deepEqual(combined.firstResponses, { human: 0, bot: 0, bot_reviewed: 1, unknown: 0 });
  assert.equal(combined.firstResponseAverageSeconds.bot_reviewed, 3);
  assert.equal(combined.perAdmin.has("reviewer"), false);
  assert.equal(combined.answeredTurns, 1);
  assert.equal(combined.messagesReceived, 1);
  assert.deepEqual(combined.replies, { human: 4, bot: 0, bot_reviewed: 1, unknown: 0 });
  assert.equal(combined.chatRows.length, 1);
  assert.deepEqual(combined.chatRows[0].admins, [
    { admin_id: "reviewer", messages: 0, reviewed_messages: 1 },
    { admin_id: "a1", messages: 4, reviewed_messages: 0 },
  ]);

  const recent = {
    find(filter: Document) {
      return { project: () => ({ toArray: async () => filter.role === "user"
        ? [{ role: "user", conversation_id: "recent", created_timestamp: new Date(Date.now() - 30_000) }]
        : [] }) };
    },
  } as unknown as Collection<Document>;
  const pending = await computeResponseStats(recent, {});
  assert.equal(pending.totalTurns, 1);
  assert.equal(pending.eligible10minTurns, 0);
  assert.equal(pending.eligible12hTurns, 0);
  console.log("Dashboard response metrics passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
