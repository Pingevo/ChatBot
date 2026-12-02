// Assignment service — adapted from ChatBotPDigg/src/services/chatAssignment.js
// ระบบแบ่งงานแชทแบบ round-robin 3 โหมด:
// 1. equal_global — วนทุก agent ทั้งระบบ 1→2→3→1
// 2. equal_per_shop — วนเฉพาะ agent ในทีมของร้านนั้น
// 3. equal_per_platform — วนเฉพาะ agent ตามแพลตฟอร์ม (shopee/lazada/tiktok)
//
// ⚠️ ไม่มีการยิง Shopee API ใดๆ — ทำงานใน MongoDB ของเราเท่านั้น
import { Document, ObjectId } from "mongodb";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { logAdminEvent } from "./adminLogService";
import { bangkokDate, findItimeUser, getItimeSchedule, scheduleWorkingNow } from "./itimeScheduleService";
import { getSystemConfig } from "./systemConfigService";

export type AssignmentMode = "equal_global" | "equal_per_shop" | "equal_per_platform";

export interface AssignmentConfigDoc extends Document {
  config_key: string;
  mode: AssignmentMode;
  updated_by: string;
  updated_at: Date;
}

export interface AssignmentCursorDoc extends Document {
  pool_key: string;
  last_assigned_admin_id: string;
  updated_at: Date;
}

export interface ShopTeamAssignmentDoc extends Document {
  shop_id: string;
  admin_id: string;
  is_active: boolean;
  role_on_shop?: string;
  added_at: Date;
}

export interface PlatformTeamAssignmentDoc extends Document {
  platform: string;
  admin_id: string;
  is_active: boolean;
  added_at: Date;
}

// รายชื่อ agent ทั้งหมดเรียงตามวันที่สร้างบัญชี — ใช้เป็น pool กลางของโหมด global
// ใช้ admin_id (string) ทั้งระบบเพื่อให้ตรงกับ shopTeamAssignments / platformTeamAssignments
// ⚠️ เฉพาะ role=admin เท่านั้นที่ถูกจ่ายแชท — superadmin และ dev ไม่ถูกจ่าย
// ⚠️ Phase 7.9 — กรองเฉพาะที่ is_accepting_chats !== false (คนลาหยุดจะไม่ถูกจ่าย)
async function allAgentsOrdered(): Promise<string[]> {
  const coll = await getCollection<{ admin_id: string; email: string; lunch_shift?: "12" | "13"; manual_chat_until?: Date; created_at: Date; active: boolean; role: string; is_accepting_chats?: boolean; is_active_agent?: boolean }>(COLLECTIONS.admins);
  const itimeOn = (await getSystemConfig()).itime_schedule_enabled === true;
  const docs = await coll
    .find({ active: { $ne: false }, role: "admin", ...(itimeOn ? { is_active_agent: { $ne: false } } : {}) })
    .sort({ created_at: 1 })
    .project<{ admin_id: string; email: string; lunch_shift?: "12" | "13"; manual_chat_until?: Date; is_accepting_chats?: boolean }>({ admin_id: 1, email: 1, lunch_shift: 1, manual_chat_until: 1, is_accepting_chats: 1 })
    .toArray();
  if (!itimeOn) return docs.filter((doc) => doc.is_accepting_chats !== false).map((doc) => doc.admin_id);
  const now = new Date();
  const yesterday = bangkokDate(new Date(now.getTime() - 86400000));
  const tomorrow = bangkokDate(new Date(now.getTime() + 86400000));
  const schedule = await getItimeSchedule(yesterday, tomorrow);
  // iTime ดึงไม่ได้/ข้อมูลเก่าเกิน → อย่าตัดใครออก: fallback ปุ่มรับแชทเดิม (is_accepting_chats)
  if (!schedule || schedule.stale) return docs.filter((doc) =>
    (doc.manual_chat_until && new Date(doc.manual_chat_until).getTime() <= now.getTime()) || doc.is_accepting_chats !== false
  ).map((doc) => doc.admin_id);
  return docs.filter((doc) => {
    const user = findItimeUser(schedule.data.users, doc.email);
    if (!user) return false;
    if (doc.manual_chat_until && new Date(doc.manual_chat_until).getTime() > now.getTime()) return doc.is_accepting_chats !== false;
    return scheduleWorkingNow(user, Math.floor(now.getTime() / 1000), doc.lunch_shift);
  }).map((doc) => doc.admin_id);
}

export async function isAutoAssignableAdmin(adminId: string): Promise<boolean> {
  return (await allAgentsOrdered()).includes(adminId);
}

// สร้าง { poolKey, orderedAgentIds } ตามโหมด — จุดเดียวที่ตัดสินใจ "ขอบเขตคิว"
// ⚠️ กรองเฉพาะ role=admin เท่านั้น — superadmin และ dev ไม่ถูกจ่ายแชท
// ⚡ C1 — เพิ่ม source ใน pool_key เพื่อแยก cursor ตามหน้า (ticket/botworker/shadowbot/...)
//   ตัวอย่าง: pool_key = "global:ticket" / "shop:12345:shadowbot" / "platform:shopee:botworker"
//   ทำให้แต่ละหน้ามี cursor อิสระ ไม่กระทบกัน
async function buildPool(
  mode: AssignmentMode,
  shop: { shop_id: string; platform: string },
  source: string = "ticket"
): Promise<{ poolKey: string; orderedAgentIds: string[] }> {
  // ดึง admin_ids ที่เป็น role=admin ทั้งหมด เพื่อใช้กรอง
  const adminOnlyIds = new Set(await allAgentsOrdered());

  if (mode === "equal_per_shop") {
    const coll = await getCollection<ShopTeamAssignmentDoc>(COLLECTIONS.shopTeamAssignments);
    const rows = await coll
      .find({ shop_id: shop.shop_id, is_active: true })
      .sort({ added_at: 1 })
      .project<{ admin_id: string }>({ admin_id: 1 })
      .toArray();
    // กรองเฉพาะที่เป็น role=admin
    const agentIds = rows.map((r) => r.admin_id).filter((id) => id && adminOnlyIds.has(id));
    // ถ้าไม่มีทีมร้านเลย → fallback ใช้ทุก admin (กันงานตกหล่น)
    const finalIds = agentIds.length > 0 ? agentIds : Array.from(adminOnlyIds);
    return { poolKey: `shop:${shop.shop_id}:${source}`, orderedAgentIds: finalIds };
  }
  if (mode === "equal_per_platform") {
    const coll = await getCollection<PlatformTeamAssignmentDoc>(COLLECTIONS.platformTeamAssignments);
    const rows = await coll
      .find({ platform: shop.platform, is_active: true })
      .sort({ added_at: 1 })
      .project<{ admin_id: string }>({ admin_id: 1 })
      .toArray();
    // กรองเฉพาะที่เป็น role=admin
    const agentIds = rows.map((r) => r.admin_id).filter((id) => id && adminOnlyIds.has(id));
    // ถ้าไม่มีทีมแพลตฟอร์มเลย → fallback ใช้ทุก admin (กันงานตกหล่น)
    const finalIds = agentIds.length > 0 ? agentIds : Array.from(adminOnlyIds);
    return { poolKey: `platform:${shop.platform}:${source}`, orderedAgentIds: finalIds };
  }
  // equal_global (default)
  return { poolKey: `global:${source}`, orderedAgentIds: Array.from(adminOnlyIds) };
}

// ⚡ Phase 2B.2-final — typed selection: แยก "claim ไม่ได้เพราะ contention"
//   ออกจาก "pool ว่างจริง" — caller ห้ามแปล contention เป็น queued/no_available_admin
//   (eligible admins มีอยู่แต่ claim พิสูจน์ไม่ได้ = retryable failure ไม่ใช่ business state)
export type AgentSelection =
  | { result: "reserved"; agentId: string }
  | { result: "no_eligible_agent" }
  | { result: "contention" };

// เดินคิว 1→2→3→4→1 ไม่สนภาระงาน — ข้าม agent ที่ active=false แต่ไม่ขยับตำแหน่งคิว
// ใช้ admin_id (string) ทั้งระบบ
// ⚠️ เช็คเพิ่มว่า role=admin เท่านั้น (กันกรณี role เปลี่ยนหลังเข้าคิว)
// ⚡ Phase 2B.2-arch — reservation-order: ตำแหน่งคิวถูก claim แบบ atomic ณ เวลาเลือก
//   (CAS บน cursor doc — unique pool_key) ไม่ใช่เขียนหลัง commit:
//     - conversations พร้อมกัน → claim serialize → ได้ admin คนละคนตามลำดับ
//     - commit ของ caller ล้มเหลว → position forfeit (bounded skip — rotation ไม่ rewind)
//     - ไม่มี cursor write หลัง commit → delayed emit/transition เก่า rewind ไม่ได้
//   fence = observed last value → stale observer แพ้ CAS → อ่านใหม่ (bounded 3 ครั้ง)
//   CAS miss ครบ cap แต่ eligible มี → contention (retryable) ไม่ใช่ no_eligible_agent
export async function reserveNextAgent(
  poolKey: string,
  orderedAgentIds: string[]
): Promise<AgentSelection> {
  if (!orderedAgentIds.length) return { result: "no_eligible_agent" };
  const cursorColl = await getCollection<AssignmentCursorDoc>(COLLECTIONS.assignmentCursors);
  const adminColl = await getCollection<{
    admin_id: string; active: boolean; role: string; is_accepting_chats?: boolean; is_active_agent?: boolean;
  }>(COLLECTIONS.admins);
  const itimeOn = (await getSystemConfig()).itime_schedule_enabled === true;
  for (let attempt = 0; attempt < 3; attempt++) {
    const cursor = await cursorColl.findOne({ pool_key: poolKey });
    const lastId = cursor?.last_assigned_admin_id ? String(cursor.last_assigned_admin_id) : null;
    const startIdx = lastId ? orderedAgentIds.findIndex((id) => String(id) === lastId) : -1;
    let next: string | null = null;
    for (let step = 1; step <= orderedAgentIds.length; step++) {
      const idx = (startIdx + step + orderedAgentIds.length) % orderedAgentIds.length;
      const cand = orderedAgentIds[idx];
      // eslint-disable-next-line no-await-in-loop
      const agent = await adminColl.findOne({
        admin_id: cand,
        active: { $ne: false },
        role: "admin",
        ...(itimeOn ? { is_active_agent: { $ne: false } } : {}),
      });
      if (agent && await isAutoAssignableAdmin(cand)) { next = cand; break; }
    }
    if (!next) return { result: "no_eligible_agent" }; // ทั้งคิวพักหมด — pool ว่างจริง
    if (!cursor) {
      // first claim — unique pool_key arbitrates concurrent inserts
      try {
        await cursorColl.insertOne({
          pool_key: poolKey, last_assigned_admin_id: next, updated_at: new Date(),
        } as AssignmentCursorDoc);
        return { result: "reserved", agentId: next };
      } catch (e) {
        if ((e as { code?: number })?.code !== 11000) throw e;
        continue; // คนอื่น insert ก่อน → อ่านใหม่
      }
    }
    // CAS claim — fence บน observed last value (stale observer แพ้ → retry fresh)
    const claim = await cursorColl.updateOne(
      { pool_key: poolKey, last_assigned_admin_id: cursor.last_assigned_admin_id ?? null },
      { $set: { last_assigned_admin_id: next, updated_at: new Date() } }
    );
    if (claim.matchedCount === 1) return { result: "reserved", agentId: next };
    // CAS miss — cursor ถูก claim ไปแล้ว → compute ตำแหน่งถัดไปจากค่าจริง
  }
  return { result: "contention" }; // claim พิสูจน์ไม่ได้ — retryable ไม่ใช่ "ไม่มี admin"
}

export interface HandoffCandidate {
  admin_id: string;
  name: string;
  pool_key: string;
  suggested: boolean;
  suggestion_reason?: "previous_admin" | "round_robin";
}

/** Preview the existing assignment pool without reserving or advancing its round-robin cursor. */
export async function previewHandoffCandidates(
  shop: { shop_id: string; platform: string },
  source = "botworker",
  conversationId?: string
): Promise<HandoffCandidate[]> {
  const mode = await getActiveAssignmentConfig();
  const { poolKey, orderedAgentIds } = await buildPool(mode, shop, source);
  if (!orderedAgentIds.length) return [];
  const adminColl = await getCollection<{
    admin_id: string; name?: string; username?: string; active?: boolean; role?: string;
    is_accepting_chats?: boolean; is_active_agent?: boolean;
  }>(COLLECTIONS.admins);
  const agents = await adminColl.find({
    admin_id: { $in: orderedAgentIds }, active: { $ne: false }, role: "admin",
    is_active_agent: { $ne: false },
  }).toArray();
  const byId = new Map(agents.map((agent) => [agent.admin_id, agent]));
  const onlineIds = orderedAgentIds.filter((id) => byId.has(id));
  if (!onlineIds.length) return [];
  const cursor = await getCollection<AssignmentCursorDoc>(COLLECTIONS.assignmentCursors)
    .then((coll) => coll.findOne({ pool_key: poolKey }));
  const lastIndex = cursor?.last_assigned_admin_id ? onlineIds.indexOf(String(cursor.last_assigned_admin_id)) : -1;
  let preferredId: string | undefined;
  if (conversationId && source === "botworker") {
    const { getSystemConfig } = await import("./systemConfigService");
    if ((await getSystemConfig()).assignment_prefer_previous_admin !== false) {
      const prior = await getCollection<{ conversation_id: string; source: string; previous_assigned_to?: string }>(COLLECTIONS.testStatusConversation)
        .then((coll) => coll.findOne({ conversation_id: conversationId, source }));
      if (prior?.previous_assigned_to && onlineIds.includes(prior.previous_assigned_to)) preferredId = prior.previous_assigned_to;
    }
  }
  const suggestedId = preferredId || onlineIds[(lastIndex + 1 + onlineIds.length) % onlineIds.length];
  return onlineIds.map((id) => {
    const agent = byId.get(id)!;
    return { admin_id: id, name: agent.name || agent.username || id, pool_key: poolKey,
      suggested: id === suggestedId,
      ...(id === suggestedId ? { suggestion_reason: preferredId ? "previous_admin" as const : "round_robin" as const } : {}) };
  });
}

/** Revalidate reviewer-selected assignee against the live online pool at commit time. */
export async function isOnlineHandoffCandidate(
  adminId: string,
  shop: { shop_id: string; platform: string },
  source = "botworker"
): Promise<boolean> {
  if (!adminId) return false;
  const candidates = await previewHandoffCandidates(shop, source);
  return candidates.some((candidate) => candidate.admin_id === adminId);
}

// ดึง config ปัจจุบัน — สร้าง default ถ้ายังไม่มี
export async function getActiveAssignmentConfig(): Promise<AssignmentMode> {
  const coll = await getCollection<AssignmentConfigDoc>(COLLECTIONS.assignmentConfigs);
  let config = await coll.findOne({ config_key: "main_config" });
  if (!config) {
    await coll.insertOne({
      config_key: "main_config",
      mode: "equal_global",
      updated_by: "initial_setup",
      updated_at: new Date(),
    } as AssignmentConfigDoc);
    config = await coll.findOne({ config_key: "main_config" });
  }
  return config?.mode || "equal_global";
}

// ตั้งโหมด assignment
export async function setAssignmentMode(mode: AssignmentMode, updatedBy = "admin"): Promise<void> {
  const coll = await getCollection<AssignmentConfigDoc>(COLLECTIONS.assignmentConfigs);
  await coll.updateOne(
    { config_key: "main_config" },
    { $set: { mode, updated_by: updatedBy, updated_at: new Date() } },
    { upsert: true }
  );
  await logAdminEvent({
    action_type: "assignment.mode_change",
    actor: updatedBy,
    metadata: { mode },
  });
}

// ⚡ Phase 2B.2 — selection + reservation: shop gate + mode + pool + reserveNextAgent
//   (ตำแหน่งคิวถูก claim แบบ atomic ณ จุดนี้ — commit ของ caller ล้มเหลว = forfeit)
//   คืน AgentSelection ตรงๆ — contention ต้องถึง caller ไม่ถูกกลืนเป็น agentId:null
export async function selectNextAgent(
  shop: { shop_id: string; platform: string },
  source: string = "ticket"
): Promise<AgentSelection & { mode: AssignmentMode }> {
  const mode = await getActiveAssignmentConfig();
  const shopColl = await getCollection<{ shop_id: string; platform: string; enabled_for_chat: boolean }>(COLLECTIONS.shops);
  const shopDoc = await shopColl.findOne({ shop_id: shop.shop_id, platform: shop.platform });
  const none = { result: "no_eligible_agent" as const, mode };
  if (!shopDoc) return none;
  // ถ้าร้านปิดดึงข้อความแล้ว → ไม่มอบหมาย
  if (shopDoc.enabled_for_chat === false) return none;

  const { poolKey, orderedAgentIds } = await buildPool(mode, shopDoc, source);
  if (!orderedAgentIds.length) return none;

  const selection = await reserveNextAgent(poolKey, orderedAgentIds);
  return { ...selection, mode };
}

// lead/admin ย้ายงานเอง — ไม่แตะคิว round-robin
// ⚡ Phase 2J — เขียน assigned_to ลง status_conversation (ไม่ใช่ conversations ที่โดน dump ทับ)
export async function reassignConversation(
  conv: { _id: ObjectId; conversation_id: string; shop_id: string },
  newAgentId: string | null,
  actor: string,
  reason?: string
): Promise<void> {
  // from_admin_id อ่านจาก meta (authority) ไม่ใช่ raw conv field
  const { statusConversationService } = await import("./statusConversationService");
  const meta = await statusConversationService.getMeta(conv.conversation_id);
  const fromAdminId = meta?.assigned_to || null;
  const mode = await getActiveAssignmentConfig();

  // ⚡ Phase 2J — เขียนลง status_conversation แทน conversations
  // ส่ง newAgentId ตรงๆ: null = unassign (ล้าง owner) ห้าม || undefined
  await statusConversationService.updateStatus(
    conv.conversation_id,
    "handoff",
    newAgentId,
    actor
  );

  await logAdminEvent({
    action_type: "chat_reassigned",
    actor,
    target_admin_id: newAgentId || undefined,
    conversation_id: conv.conversation_id,
    shop_id: conv.shop_id,
    metadata: { from_admin_id: fromAdminId, reason: reason || null },
  });
}

// เพิ่ม/ลบ agent ในทีมของร้าน
export async function addAgentToShop(shopId: string, adminId: string, roleOnShop?: string): Promise<void> {
  const coll = await getCollection<ShopTeamAssignmentDoc>(COLLECTIONS.shopTeamAssignments);
  await coll.updateOne(
    { shop_id: shopId, admin_id: adminId },
    { $set: { is_active: true, role_on_shop: roleOnShop }, $setOnInsert: { added_at: new Date() } },
    { upsert: true }
  );
  await logAdminEvent({
    action_type: "assignment.shop_team_add",
    actor: adminId,
    metadata: { shop_id: shopId, role_on_shop: roleOnShop },
  });
}

export async function removeAgentFromShop(shopId: string, adminId: string): Promise<void> {
  const coll = await getCollection<ShopTeamAssignmentDoc>(COLLECTIONS.shopTeamAssignments);
  await coll.updateOne(
    { shop_id: shopId, admin_id: adminId },
    { $set: { is_active: false } }
  );
  await logAdminEvent({
    action_type: "assignment.shop_team_remove",
    actor: adminId,
    metadata: { shop_id: shopId },
  });
}

// เพิ่ม/ลบ agent ในทีมของแพลตฟอร์ม
export async function addAgentToPlatform(platform: string, adminId: string): Promise<void> {
  const coll = await getCollection<PlatformTeamAssignmentDoc>(COLLECTIONS.platformTeamAssignments);
  await coll.updateOne(
    { platform, admin_id: adminId },
    { $set: { is_active: true }, $setOnInsert: { added_at: new Date() } },
    { upsert: true }
  );
  await logAdminEvent({
    action_type: "assignment.platform_team_add",
    actor: adminId,
    metadata: { platform },
  });
}

export async function removeAgentFromPlatform(platform: string, adminId: string): Promise<void> {
  const coll = await getCollection<PlatformTeamAssignmentDoc>(COLLECTIONS.platformTeamAssignments);
  await coll.updateOne(
    { platform, admin_id: adminId },
    { $set: { is_active: false } }
  );
  await logAdminEvent({
    action_type: "assignment.platform_team_remove",
    actor: adminId,
    metadata: { platform },
  });
}

export const assignmentService = {
  getActiveAssignmentConfig,
  setAssignmentMode,
  selectNextAgent,
  reassignConversation,
  addAgentToShop,
  removeAgentFromShop,
  addAgentToPlatform,
  removeAgentFromPlatform,
  buildPool,
  reserveNextAgent,
  previewHandoffCandidates,
  isOnlineHandoffCandidate,
  isAutoAssignableAdmin,
};
