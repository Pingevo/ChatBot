// รัน: npx tsx scripts/test-chat-tags.ts
// setConversationTag (statusConversationService จริง) บน fake Mongo — mock เฉพาะ mongoClient
import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./test-chat-tags-hooks.mjs", import.meta.url));

async function main() {
  const { setConversationTag, getMeta } = await import("../src/backend/service/statusConversationService");
  const tags = async () => (await getMeta("shp_1"))?.tag_ids;

  await setConversationTag("shp_1", "t1", true);
  assert.deepEqual(await tags(), ["t1"], "add creates meta doc (upsert)");
  await setConversationTag("shp_1", "t1", true);
  assert.deepEqual(await tags(), ["t1"], "add is idempotent");
  await setConversationTag("shp_1", "t2", true);
  assert.deepEqual(await tags(), ["t1", "t2"]);
  await setConversationTag("shp_1", "t1", false);
  assert.deepEqual(await tags(), ["t2"], "remove only the given tag");
  await setConversationTag("shp_2", "t1", false);
  assert.equal(await getMeta("shp_2"), null, "remove never creates meta doc");

  const { botTagKeys, applyBotTags } = await import("../src/backend/service/botAutoTags");
  const { getCollection, COLLECTIONS } = await import("../src/backend/db/mongoClient");
  assert.deepEqual(botTagKeys({ intent: { intent: "warranty_claim" } }), ["warranty_claim"]);
  assert.deepEqual(botTagKeys({ intent: "product_spec" }), ["product_spec"]);
  assert.deepEqual(botTagKeys({ intent: { intent: "greeting" } }), [], "greeting ไม่ติดแท็ก");
  assert.deepEqual(botTagKeys({ intent: { intent: "other" } }), [], "other ไม่ติดแท็ก");
  assert.deepEqual(botTagKeys({ intent: { intent: "handoff" } }), [], "ค่านอก classifier ไม่ติด");
  assert.deepEqual(botTagKeys({ intent: {}, handoff_required: true }), ["handoff"]);
  assert.deepEqual(botTagKeys({ intent: { intent: "warranty_claim" }, handoff_required: true }), ["warranty_claim", "handoff"]);
  assert.deepEqual(botTagKeys({}), []);

  await applyBotTags("shp_9", { intent: { intent: "warranty_claim" }, handoff_required: true });
  await applyBotTags("shp_9", { intent: { intent: "warranty_claim" } });
  const test = await (await getCollection(COLLECTIONS.testStatusConversation)).findOne({ conversation_id: "shp_9", source: "botworker" });
  assert.deepEqual((test as { bot_tag_ids?: string[] }).bot_tag_ids, ["bot:warranty_claim", "bot:handoff"], "idempotent, ติดทั้ง intent+handoff");
  const defs = await (await getCollection(COLLECTIONS.chatTags)).find({}).toArray();
  assert.equal(defs.length, 2, "นิยามแท็กสร้างครั้งเดียว");
  assert.equal(await getMeta("shp_9"), null, "ไม่แตะ status_conversation จริง");
  await applyBotTags("shp_8", { intent: { intent: "greeting" } });
  assert.equal(await (await getCollection(COLLECTIONS.testStatusConversation)).findOne({ conversation_id: "shp_8" }), null, "ไม่มีแท็ก → ไม่เขียนอะไร");

  const { conversationIdsByTags, parseInboxFilters } = await import("../src/backend/lib/inboxFilters");
  const base = { platforms: [], shops: [], chatStatus: "all", msgStatus: "all", sort: "recent" };
  assert.deepEqual(parseInboxFilters(JSON.stringify(base))?.tags, [], "ไม่มี tags → [] (เข้ากันได้กับ client เก่า)");
  assert.deepEqual(parseInboxFilters(JSON.stringify({ ...base, tags: ["a"] }))?.tags, ["a"]);
  assert.equal(parseInboxFilters(JSON.stringify({ ...base, tags: [1] })), null, "tags ผิดชนิด → 422");
  assert.equal(parseInboxFilters(JSON.stringify({ ...base, tags: Array(21).fill("a") })), null, "tags เกิน 20 → 422");

  // shp_1 มี t2 (คนติด), shp_9 มี bot:warranty_claim + bot:handoff (บอทติด)
  assert.deepEqual(await conversationIdsByTags(["t2"], false), ["shp_1"]);
  assert.deepEqual(await conversationIdsByTags(["bot:handoff"], false), [], "tickets จริงไม่เห็นแท็กบอท");
  assert.deepEqual(await conversationIdsByTags(["bot:handoff"], true), ["shp_9"], "botworker เห็นแท็กบอท");
  assert.deepEqual((await conversationIdsByTags(["t2", "bot:handoff"], true)).sort(), ["shp_1", "shp_9"], "any-of");

  const ts = await import("../src/backend/service/testStatusConversationService");
  const bot = async (id: string) => ((await ts.getTestStatus(id, "botworker")) as { bot_tag_ids?: string[] } | null)?.bot_tag_ids;
  const seed = async (id: string) => { await applyBotTags(id, { intent: { intent: "warranty_claim" }, handoff_required: true }); };

  await seed("c1");
  await ts.updateTestStatus("c1", "botworker", "handoff");
  assert.deepEqual(await bot("c1"), ["bot:warranty_claim", "bot:handoff"], "เปลี่ยนสถานะโดยไม่ assign → ไม่ถอด รอแอดมิน");
  await ts.updateTestStatus("c1", "botworker", "open", "admin1");
  assert.deepEqual(await bot("c1"), ["bot:warranty_claim"], "assign ผ่าน updateTestStatus → ถอดเฉพาะ รอแอดมิน");

  await seed("c2");
  assert.equal(await ts.manualTestAssign("c2", "botworker", "admin1", null), true);
  assert.deepEqual(await bot("c2"), ["bot:warranty_claim"], "manualTestAssign ถอด รอแอดมิน");
  await seed("c3");
  assert.equal(await ts.tryTestAssign("c3", "botworker", "admin1", "auto"), true);
  assert.deepEqual(await bot("c3"), ["bot:warranty_claim"], "tryTestAssign ถอด รอแอดมิน");

  await seed("c4");
  await ts.closeTestConversation("c4", "botworker", "admin1");
  assert.deepEqual(await bot("c4"), [], "ปิดแชท → เคลียร์แท็กบอท");
  await seed("c5");
  await ts.reopenTestConversation("c5", "botworker", "admin1", "handoff");
  assert.equal((await bot("c5"))?.length, 2, "admin reopen → แท็กบอทคงเดิม");
  await ts.reopenTestConversation("c5", "botworker", undefined, "bot");
  assert.deepEqual(await bot("c5"), [], "ลูกค้าทักกลับ (reopen bot) → เคลียร์แท็กบอท");

  await setConversationTag("c6", "t9", true);
  await seed("c6");
  await ts.closeTestConversation("c6", "botworker", "admin1");
  assert.deepEqual((await getMeta("c6"))?.tag_ids, ["t9"], "ปิดแชทไม่แตะแท็กที่คนติด");

  const { clearConversationTags } = await import("../src/backend/service/statusConversationService");
  await seed("c7");
  await setConversationTag("c7", "t9", true);
  await clearConversationTags("c7");
  await ts.clearTestBotTags("c7", "botworker");
  assert.deepEqual((await getMeta("c7"))?.tag_ids, [], "ถอดทุกแท็กที่คนติด");
  assert.deepEqual(await bot("c7"), [], "ถอดทุกแท็กที่บอทติด");
  await clearConversationTags("c8");
  await ts.clearTestBotTags("c8", "botworker");
  assert.equal(await getMeta("c8"), null, "clear ไม่สร้าง doc ใหม่");
  assert.equal(await ts.getTestStatus("c8", "botworker"), null);
  console.log("chat-tags: ok");
}

main().catch((e) => { console.error(e); process.exit(1); });
