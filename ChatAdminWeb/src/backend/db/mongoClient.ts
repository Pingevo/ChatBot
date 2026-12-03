// MongoDB connection singleton — server-side only.
import { MongoClient, Db, Document, IndexSpecification, CreateIndexesOptions } from "mongodb";
import { serverConfig } from "../lib/config";

let _client: MongoClient | null = null;
let _db: Db | null = null;

export async function getDb(): Promise<Db> {
  if (_db) return _db;
  _client = new MongoClient(serverConfig.mongoUri, {
    serverSelectionTimeoutMS: 5000,
  });
  await _client.connect();
  _db = _client.db(serverConfig.mongoDbName);
  return _db;
}

export async function getCollection<T extends Document = Document>(
  name: string
) {
  const db = await getDb();
  return db.collection<T>(name);
}

// Collection names (from config — matches ADMIN_MONGO_COLLECTION_* env vars)
export const COLLECTIONS = serverConfig.collections;

/** Create an index, ignoring "already exists with different options" errors
 * (codes 85/86) — several collections were pre-provisioned with equivalent
 * indexes (e.g. different `background` flag) before this codebase existed. */
async function safeCreateIndex(
  db: Db,
  collectionName: string,
  spec: IndexSpecification,
  options?: CreateIndexesOptions
): Promise<void> {
  try {
    await db.collection(collectionName).createIndex(spec, options);
  } catch (e) {
    const code = (e as { code?: number })?.code;
    if (code === 85 || code === 86) return; // IndexOptionsConflict / IndexKeySpecsConflict
    throw e;
  }
}

export async function ensureIndexes(): Promise<void> {
  const db = await getDb();
  // ⚡ Phase 3B-6-fix / 5.0-compat — drop old chat_annotations indexes ก่อนสร้างตัวใหม่
  //   เดิมใช้ 2 partial index (มี batch_id / ไม่มี batch_id) แต่ MongoDB 5.0 ไม่รองรับ
  //   `$exists: false` ใน partialFilterExpression → index ตัว legacy สร้างไม่ได้ (code 67)
  //   ปัจจุบันใช้ unique index ธรรมดาตัวเดียวบน { scope, conversation_id, generation_batch_id }
  //   → MongoDB index doc ที่ไม่มี field เป็น null → unique บังคับ 1 ต่อ (scope, conversation_id)
  //   สำหรับ legacy docs อัตโนมัติ (ไม่ต้องพึ่ง $exists: false)
  //   ต้อง drop ทั้ง 2 ตัวเก่าก่อน ไม่งั้น safeCreateIndex เจอ code 85 (IndexOptionsConflict)
  //   แล้วเงียบ ๆ ไม่สร้างตัวใหม่
  for (const name of [
    "scope_1_conversation_id_1",
    "scope_1_conversation_id_1_generation_batch_id_1",
  ]) {
    try {
      await db.collection(COLLECTIONS.chatAnnotations).dropIndex(name);
    } catch {
      // index อาจไม่มี (fresh install) → ไม่เป็นไร
    }
  }
  // ⚡ migration — test_status_conversation เดิม unique(conversation_id) เดี่ยว
  //   → conv เดียวกันมี doc ได้แค่ source เดียว (botworker parallel ชน test_assignment/test_chat/shadowbot)
  //   drop unique เดิม + drop non-unique compound เก่า → สร้างใหม่: unique(source,conversation_id) + non-unique(conversation_id)
  try {
    const tsc = db.collection(COLLECTIONS.testStatusConversation);
    for (const idx of await tsc.indexes()) {
      const keys = Object.keys(idx.key || {});
      const isSingleConv = keys.length === 1 && keys[0] === "conversation_id";
      const isCompound = keys.length === 2 && keys[0] === "source" && keys[1] === "conversation_id";
      if (idx.name && ((isSingleConv && !!idx.unique) || (isCompound && !idx.unique))) {
        await tsc.dropIndex(idx.name);
      }
    }
  } catch {
    // collection/index อาจยังไม่มี (fresh install) → ข้าม
  }
  await Promise.all([
    safeCreateIndex(db, COLLECTIONS.admins, { email: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.admins, { username: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.admins, { admin_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.sessions, { token_hash: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.sessions, { admin_id: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.authTokens, { token_hash: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.authTokens, { expires_at: 1 }, { expireAfterSeconds: 0 }),
    safeCreateIndex(db, COLLECTIONS.authTokens, { admin_id: 1, purpose: 1, used: 1 }, { sparse: true }),
    // conversations / messages — these indexes already exist in production
    // (created previously, likely from the original architecture); creating
    // them again here is idempotent (safeCreateIndex tolerates option
    // mismatches) and keeps fresh environments in sync.
    safeCreateIndex(db, COLLECTIONS.conversations, { shop_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { conversation_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.conversations, { shop_id: 1, conversation_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { platform: 1, shop_id: 1, pinned: -1, last_message_timestamp: -1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { platform: 1, shop_id: 1, unread_count: 1, pinned: -1, last_message_timestamp: -1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { shop_id: 1, to_name: 1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { role: 1, created_timestamp: 1 }),
    safeCreateIndex(db, COLLECTIONS.shopeeOutboundOperations, { state: 1, updated_at: 1, "attribution.kind": 1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { shop_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { conversation_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { message_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.messages, { conversation_id: 1, created_timestamp: 1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { shop_id: 1, created_timestamp: -1 }),
    // Phase 7 — platform field + idempotency + data writer monitoring
    safeCreateIndex(db, COLLECTIONS.messages, { platform: 1, shop_id: 1, created_timestamp: -1 }),
    safeCreateIndex(db, COLLECTIONS.messages, { reply_to_message_id: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.messages, { data_received_at: -1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.conversations, { platform: 1, status: 1, unread_count: 1 }),
    // ⚡ botworker/admin list ที่ไม่ filter platform/shop_id — ต้อง sort ด้วย last_message_timestamp
    //   โดยไม่มี compound index (leading fields = platform/shop_id) รองรับ → ต้องมี standalone index
    safeCreateIndex(db, COLLECTIONS.conversations, { last_message_timestamp: -1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { last_message_timestamp: -1, conversation_id: -1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { last_message_timestamp: 1, conversation_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { to_name: 1, conversation_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.conversations, { pinned: -1, last_message_timestamp: -1 }),
    // ⚡ Phase 1 pagination — compound sort + cursor tiebreaker (กันข้ามแชทที่ timestamp เดียวกัน)
    safeCreateIndex(db, COLLECTIONS.conversations, { pinned: -1, last_message_timestamp: -1, conversation_id: -1 }),
    // ⚡ botworker scope mapping (2D-review) — name branch {platform,shop_name∈}
    //   ต้องไม่ COLLSCAN; partial $gt:"" = usable string shop_name เท่านั้น
    //   (docs ส่วนใหญ่ไม่มี shop_name ห้าม bloat) — declaration เท่านั้น,
    //   production index creation = operator approval gate แยกต่างหาก
    safeCreateIndex(db, COLLECTIONS.conversations, { platform: 1, shop_name: 1, shop_id: 1 }, {
      name: "platform_1_shop_name_1_shop_id_1",
      partialFilterExpression: { shop_name: { $gt: "" } },
    }),
    // ⚡ Phase 1 pagination — index สำหรับ pre-fetch assigned_to ids
    safeCreateIndex(db, COLLECTIONS.statusConversation, { conversation_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { assigned_to: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { pinned: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { pinned_by_admin_ids: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { tag_ids: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.chatTags, { tag_id: 1 }, { unique: true }),
    // ⚡ Phase 2B.4 — Python-owned conversation_products: one doc per
    //   conversation_id (claim-episode CAS + timeline upsert rely on it).
    //   sparse เหมือน statusConversation — docs ขาด key ไม่นับ unique
    safeCreateIndex(db, COLLECTIONS.conversationProducts, { conversation_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.tickets, { ticket_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.tickets, { status: 1 }),
    safeCreateIndex(db, COLLECTIONS.tickets, { channel: 1 }),
    safeCreateIndex(db, COLLECTIONS.tickets, { assigned_to: 1 }),
    safeCreateIndex(db, COLLECTIONS.shops, { shop_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.shops, { shopname: 1 }),
    safeCreateIndex(db, COLLECTIONS.shops, { platform: 1, shop_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.customers, { platform: 1 }),
    safeCreateIndex(db, COLLECTIONS.customers, { buyer_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.customers, { name: 1 }),
    safeCreateIndex(db, COLLECTIONS.customers, { platform: 1, buyer_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.customers, { platform: 1, last_active_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.customers, { platform: 1, name: 1 }),
    safeCreateIndex(db, COLLECTIONS.adminLogs, { admin_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.adminLogs, { ticket_id: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.adminLogs, { timestamp: 1 }),
    safeCreateIndex(db, COLLECTIONS.adminLogs, { action_type: 1, timestamp: -1 }),
    // ⚡ /logs numbered pagination — sort {timestamp:-1,_id:-1} ทุก request (poll 5s หน้า 1)
    //   ไม่มี compound index → blocking sort ทั้งชุดทุกครั้ง
    safeCreateIndex(db, COLLECTIONS.adminLogs, { timestamp: -1, _id: -1 }),
    // triggers — brand new collection.
    safeCreateIndex(db, COLLECTIONS.triggers, { trigger_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.triggers, { shop_id: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.triggers, { enabled: 1 }),
    // knowledge_base — existing collection, add index for admin UI filtering.
    safeCreateIndex(db, COLLECTIONS.knowledgeBase, { type: 1, active: 1 }),
    // Phase 0 — new collections adapted from ChatBotPDigg
    // system_configs — single config key (main_config)
    safeCreateIndex(db, COLLECTIONS.systemConfigs, { config_key: 1 }, { unique: true, sparse: true }),
    // assignment_configs — mode selection (equal_global/equal_per_shop/equal_per_platform)
    safeCreateIndex(db, COLLECTIONS.assignmentConfigs, { config_key: 1 }, { unique: true, sparse: true }),
    // assignment_cursors — one cursor per pool (global/shop_id/platform)
    safeCreateIndex(db, COLLECTIONS.assignmentCursors, { pool_key: 1 }, { unique: true, sparse: true }),
    // shop_team_assignments — agent membership per shop
    safeCreateIndex(db, COLLECTIONS.shopTeamAssignments, { shop_id: 1, admin_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.shopTeamAssignments, { admin_id: 1, active: 1 }),
    // platform_team_assignments — agent membership per platform
    safeCreateIndex(db, COLLECTIONS.platformTeamAssignments, { platform: 1, admin_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.platformTeamAssignments, { admin_id: 1, is_active: 1 }),
    // shadow_replies — bot output stored locally (never sent to Shopee)
    safeCreateIndex(db, COLLECTIONS.shadowReplies, { shop_id: 1, created_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.shadowReplies, { conversation_id: 1, created_at: -1 }),
    // quick_replies — admin-configurable canned responses
    safeCreateIndex(db, COLLECTIONS.quickReplies, { quick_reply_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.quickReplies, { shop_id: 1, enabled: 1 }),
    safeCreateIndex(db, COLLECTIONS.quickReplies, { category: 1, enabled: 1 }),
    // chat_accept_sessions — track เวลาเปิด/ปิดรับแชทของ admin
    safeCreateIndex(db, COLLECTIONS.chatAcceptSessions, { session_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.chatAcceptSessions, { admin_id: 1, started_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.chatAcceptSessions, { admin_id: 1, state: 1, started_at: -1 }),
    // Phase 3 — shop_personas (per-shop bot persona: bot_name + platform)
    // 1 persona per shop — unique on (shopname, platform) หรือแค่ shopname ถ้า cross-platform
    safeCreateIndex(db, COLLECTIONS.shopPersonas, { persona_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.shopPersonas, { shopname: 1, platform: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.shopPersonas, { platform: 1, enabled: 1 }),
    // ⚡ test_chat_ratings — unique on (session_id, msg_index)
    safeCreateIndex(db, COLLECTIONS.testChatRatings, { session_id: 1, msg_index: 1 }, { unique: true }),
    safeCreateIndex(db, COLLECTIONS.testChatRatings, { platform: 1, rated_at: -1 }),
    // ⚡ test_assignment — replay results + ratings
    // ⚡ Phase 3B-4 — unique index เปลี่ยนจาก { conversation_id } → { conversation_id, replayed_by }
    //   ทำให้แต่ละ admin มี doc ของตัวเอง (admin A และ admin B replay แชทเดียวกันได้)
    safeCreateIndex(db, COLLECTIONS.testAssignment, { conversation_id: 1, replayed_by: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.testAssignment, { platform: 1, created_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.testAssignment, { final_status: 1, created_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.testAssignment, { replayed_by: 1, replayed_at: -1 }),
    // ⚡ KPI/admin-chat-result summary queries — standalone sort keys (compound ที่ lead ด้วย
    //   field อื่นใช้ sort ไม่ได้ เวลา query ไม่ filter field นั้น)
    safeCreateIndex(db, COLLECTIONS.testAssignment, { updated_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.testAssignment, { replayed_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.testChatRatings, { rated_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.shadowReplies, { created_at: -1 }),
    // ⚡ Phase 3B-1 — chat_annotations (markup dot + note)
    //   ⚡ Phase 3B-6/3B-7-fix — unique index รวม generation_batch_id เพื่อให้แยก annotation ตามรอบได้
    //   ⚡ 5.0-compat — เดิมแยกเป็น 2 partial index (มี batch_id / ไม่มี batch_id) แต่ MongoDB 5.0
    //     ไม่รองรับ `$exists: false` ใน partialFilterExpression → ยุบเป็น unique index ธรรมดาตัวเดียว
    //     บน { scope, conversation_id, generation_batch_id } — MongoDB index doc ที่ไม่มี field
    //     เป็น null → unique บังคับ 1 ต่อ (scope, conversation_id) สำหรับ legacy docs อัตโนมัติ
    //     (semantic เดิมครบทั้ง 2 ข้อ: แยกตามรอบเมื่อมี batch_id / 1 ต่อแชทเมื่อไม่มี)
    //     ⚠️ convention: "ไม่มี batch = omit field" (ไม่ใช่ explicit null) — คงไว้ใน chatAnnotationService
    safeCreateIndex(db, COLLECTIONS.chatAnnotations, { scope: 1, conversation_id: 1, generation_batch_id: 1 }, { unique: true }),
    safeCreateIndex(db, COLLECTIONS.chatAnnotations, { created_by: 1, created_at: -1 }),
    // ⚡ buffer_messages — message buffering (debounce) ก่อนเข้า processMessage
    safeCreateIndex(db, COLLECTIONS.bufferMessages, { message_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.bufferMessages, { conversation_id: 1, received_at: 1 }),
    safeCreateIndex(db, COLLECTIONS.bufferMessages, { shop_id: 1, received_at: -1 }),
    // ⚡ workflow engine (แบบ Zaapi Flow Builder)
    // workflows — flow definitions (nodes + edges)
    safeCreateIndex(db, COLLECTIONS.workflows, { workflow_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflows, { enabled: 1, status: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflows, { shop_ids: 1, enabled: 1 }),
    // ⚡ Zaapi import persistence — declaration เท่านั้น (production index = operator gate)
    // workflow_versions — immutable canonical versions ต่อ workflow
    safeCreateIndex(db, COLLECTIONS.workflowVersions, { version_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowVersions, { workflow_id: 1, version_seq: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowVersions, { workflow_id: 1, fingerprint: 1 }),
    // workflow_import_batches — idempotent apply identity
    safeCreateIndex(db, COLLECTIONS.workflowImportBatches, { batch_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowImportBatches, { source: 1, source_fingerprint: 1 }),
    // workflow_raw_snapshots — immutable sanitized provenance
    safeCreateIndex(db, COLLECTIONS.workflowRawSnapshots, { snapshot_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowRawSnapshots, { fingerprint: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflowRawSnapshots, { workflow_id: 1, version_id: 1 }),
    // workflow_bindings — unresolved binding records ต่อ version
    safeCreateIndex(db, COLLECTIONS.workflowBindings, { binding_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowBindings, { workflow_id: 1, version_id: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflowBindings, { workflow_id: 1, status: 1 }),
    // workflow_runs — state ของ flow ที่กำลังรัน/รอ reply
    safeCreateIndex(db, COLLECTIONS.workflowRuns, { run_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.workflowRuns, { conversation_id: 1, status: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflowRuns, { workflow_id: 1, conversation_id: 1, status: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflowRuns, { customer_id: 1, workflow_id: 1, status: 1 }),
    safeCreateIndex(db, COLLECTIONS.workflowRuns, { updated_at: -1 }),
    // ⚡ Phase 2J — status_conversation (จริง — ใช้กับ /tickets)
    safeCreateIndex(db, COLLECTIONS.statusConversation, { conversation_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { assigned_to: 1 }),
    safeCreateIndex(db, COLLECTIONS.statusConversation, { status: 1 }),
    // ⚡ Phase 2J — test_status_conversation (ทดสอบ — ใช้กับ test-assignment, shadowbot, replay-compare, test-chat, botworker)
    //   unique key = (source, conversation_id) — conv เดียวกันแยก doc ได้ต่อ sandbox source
    //   + non-unique conversation_id สำหรับ query เดี่ยว (legacy callers ที่ไม่รู้ source)
    safeCreateIndex(db, COLLECTIONS.testStatusConversation, { conversation_id: 1 }, { sparse: true }),
    safeCreateIndex(db, COLLECTIONS.testStatusConversation, { source: 1, conversation_id: 1 }, { unique: true }),
    // ⚡ botworker parallel sandbox — parallel admin messages + event log
    safeCreateIndex(db, COLLECTIONS.botworkerMessages, { message_id: 1 }, { unique: true, sparse: true }),
    safeCreateIndex(db, COLLECTIONS.botworkerMessages, { conversation_id: 1, created_at: 1 }),
    safeCreateIndex(db, COLLECTIONS.botworkerEvents, { conversation_id: 1, created_at: -1 }),
    safeCreateIndex(db, COLLECTIONS.botworkerEvents, { type: 1, created_at: -1 }),
  ]);
}
