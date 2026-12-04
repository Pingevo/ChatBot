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
import { auth } from "./authService";
import { bangkokDate, findItimeUser, getItimeSchedule, scheduleAvailabilityForAdmin, type ItimeUser } from "./itimeScheduleService";
import type { AdminScheduleAvailabilityProfile, ScheduleConfig } from "./itimeScheduleService";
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

export interface AssignmentAvailabilityAdmin extends AdminScheduleAvailabilityProfile {
  admin_id: string;
  role: string;
  active?: boolean;
  is_active_agent?: boolean;
}

export interface AssignmentAvailabilityContext {
  itimeEnabled: boolean;
  scheduleFresh: boolean;
  config: ScheduleConfig;
}

function _manualFallbackAccepting(admin: AssignmentAvailabilityAdmin, now: Date, itimeEnabled: boolean): boolean {
  const manualUntil = admin.manual_chat_until ? new Date(admin.manual_chat_until) : undefined;
  if (itimeEnabled && manualUntil && manualUntil.getTime() <= now.getTime()) return true;
  return admin.is_accepting_chats !== false;
}

export function selectAutoAssignableAdminIds(
  admins: AssignmentAvailabilityAdmin[],
  users: ItimeUser[],
  onlineIds: Set<string>,
  now: Date,
  context: AssignmentAvailabilityContext,
): string[] {
  const unix = Math.floor(now.getTime() / 1000);
  return admins.filter((admin) => {
    if (admin.active === false || admin.role !== "admin" || (context.itimeEnabled && admin.is_active_agent === false)) return false;
    if (!onlineIds.has(admin.admin_id)) return false;
    const user = findItimeUser(users, admin.email);
    if (!user || user.department !== "Customer Service") return false;
    if (!context.itimeEnabled || !context.scheduleFresh) return _manualFallbackAccepting(admin, now, context.itimeEnabled);
    return scheduleAvailabilityForAdmin(admin, user, unix, context.config).accepting;
  }).map((admin) => admin.admin_id);
}

export function selectManualTransferAdminIds(
  admins: AssignmentAvailabilityAdmin[],
  users: ItimeUser[],
  onlineIds: Set<string>,
  now: Date,
  context: AssignmentAvailabilityContext,
): string[] {
  const unix = Math.floor(now.getTime() / 1000);
  return admins.filter((admin) => {
    if (admin.active === false || admin.role !== "admin" || (context.itimeEnabled && admin.is_active_agent === false)) return false;
    if (!onlineIds.has(admin.admin_id)) return false;
    const user = findItimeUser(users, admin.email);
    if (!context.itimeEnabled || !context.scheduleFresh || !user) return _manualFallbackAccepting(admin, now, context.itimeEnabled);
    return scheduleAvailabilityForAdmin(admin, user, unix, context.config).accepting;
  }).map((admin) => admin.admin_id);
}

async function loadAssignmentAvailability(now = new Date()) {
  const [config, schedule, coll] = await Promise.all([
    getSystemConfig(),
    getItimeSchedule(bangkokDate(now), bangkokDate(now)),
    getCollection<AssignmentAvailabilityAdmin & { created_at: Date; name?: string; username?: string }>(COLLECTIONS.admins),
  ]);
  const itimeEnabled = config.itime_schedule_enabled === true;
  const admins = await coll.find({ active: { $ne: false }, role: "admin", ...(itimeEnabled ? { is_active_agent: { $ne: false } } : {}) })
    .sort({ created_at: 1 })
    .project<AssignmentAvailabilityAdmin & { name?: string; username?: string }>({ admin_id: 1, email: 1, role: 1, active: 1, is_active_agent: 1, is_accepting_chats: 1, manual_chat_until: 1, lunch_shift: 1, ot_accepting_date: 1, name: 1, username: 1 })
    .toArray();
  const onlineIds = await auth.getOnlineAdminIds(admins.map((admin) => admin.admin_id), now);
  return {
    admins,
    users: schedule?.data.users || [],
    onlineIds,
    context: { itimeEnabled, scheduleFresh: !!schedule && !schedule.stale, config },
  };
}

export async function listAutoAssignableAdmins(
  shop?: { shop_id: string; platform: string },
  now = new Date(),
): Promise<string[]> {
  const snapshot = await loadAssignmentAvailability(now);
  const ids = selectAutoAssignableAdminIds(snapshot.admins, snapshot.users, snapshot.onlineIds, now, snapshot.context);
  if (!shop) return ids;
  return filterAssignmentTeam(await getActiveAssignmentConfig(), shop, ids);
}

export async function isAutoAssignableAdmin(adminId: string): Promise<boolean> {
  return (await listAutoAssignableAdmins()).includes(adminId);
}

export async function isManualTransferEligible(adminId: string, now = new Date()): Promise<boolean> {
  const admin = await auth.getAdminById(adminId);
  if (!admin || !admin.active || admin.role !== "admin") return false;
  return (await import("./chatAcceptService")).chatAcceptService.resolveEffectiveChatAvailability(admin, now)
    .then((availability) => availability.accepting);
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
  const autoAssignableIds = await listAutoAssignableAdmins();
  const orderedAgentIds = await filterAssignmentTeam(mode, shop, autoAssignableIds);
  if (mode === "equal_per_shop") return { poolKey: `shop:${shop.shop_id}:${source}`, orderedAgentIds };
  if (mode === "equal_per_platform") return { poolKey: `platform:${shop.platform}:${source}`, orderedAgentIds };
  return { poolKey: `global:${source}`, orderedAgentIds };
}

async function filterAssignmentTeam(
  mode: AssignmentMode,
  shop: { shop_id: string; platform: string },
  candidateIds: string[],
): Promise<string[]> {
  if (mode === "equal_global" || !candidateIds.length) return candidateIds;
  if (mode === "equal_per_shop") {
    const rows = await getCollection<ShopTeamAssignmentDoc>(COLLECTIONS.shopTeamAssignments)
      .then((coll) => coll.find({ shop_id: shop.shop_id, is_active: true }).sort({ added_at: 1 }).project<{ admin_id: string }>({ admin_id: 1 }).toArray());
    return filterAssignmentTeamIds(rows.map((row) => row.admin_id).filter(Boolean), candidateIds);
  }
  const rows = await getCollection<PlatformTeamAssignmentDoc>(COLLECTIONS.platformTeamAssignments)
    .then((coll) => coll.find({ platform: shop.platform, is_active: true }).sort({ added_at: 1 }).project<{ admin_id: string }>({ admin_id: 1 }).toArray());
  return filterAssignmentTeamIds(rows.map((row) => row.admin_id).filter(Boolean), candidateIds);
}

export function filterAssignmentTeamIds(teamIds: string[], candidateIds: string[]): string[] {
  if (!teamIds.length) return candidateIds;
  const allowed = new Set(candidateIds);
  return teamIds.filter((id) => allowed.has(id));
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

/** List active, online, accepting admin targets across departments without touching the round-robin cursor. */
export async function listManualTransferCandidates(
  shop?: { shop_id: string; platform: string },
  source = "botworker",
  conversationId?: string
): Promise<HandoffCandidate[]> {
  const now = new Date();
  const snapshot = await loadAssignmentAvailability(now);
  const manualIds = selectManualTransferAdminIds(snapshot.admins, snapshot.users, snapshot.onlineIds, now, snapshot.context);
  const mode = await getActiveAssignmentConfig();
  const candidateIds = manualIds;
  if (!candidateIds.length) return [];
  const agents = snapshot.admins.filter((admin) => candidateIds.includes(admin.admin_id));
  const byId = new Map(agents.map((agent) => [agent.admin_id, agent]));
  const availableIds = candidateIds.filter((id) => byId.has(id));
  if (!availableIds.length) return [];
  let preferredId: string | undefined;
  if (shop && conversationId && source === "botworker") {
    const { getSystemConfig } = await import("./systemConfigService");
    if ((await getSystemConfig()).assignment_prefer_previous_admin !== false) {
      const prior = await getCollection<{ conversation_id: string; source: string; previous_assigned_to?: string }>(COLLECTIONS.testStatusConversation)
        .then((coll) => coll.findOne({ conversation_id: conversationId, source }));
      if (prior?.previous_assigned_to && availableIds.includes(prior.previous_assigned_to)) preferredId = prior.previous_assigned_to;
    }
  }
  const poolKey = `manual:${mode}:${shop?.shop_id || "all"}:${source}`;
  return availableIds.map((id) => {
    const agent = byId.get(id)!;
    return { admin_id: id, name: agent.name || agent.username || id, pool_key: poolKey,
      suggested: id === preferredId,
      ...(id === preferredId ? { suggestion_reason: "previous_admin" as const } : {}) };
  });
}

/** Preview the department-neutral manual transfer list without reserving a cursor. */
export async function previewHandoffCandidates(
  shop: { shop_id: string; platform: string },
  source = "botworker",
  conversationId?: string,
): Promise<HandoffCandidate[]> {
  return listManualTransferCandidates(shop, source, conversationId);
}

/** Revalidate reviewer-selected assignee against current manual-transfer eligibility. */
export async function isManualTransferCandidate(
  adminId: string,
  shop: { shop_id: string; platform: string },
  source = "botworker"
): Promise<boolean> {
  if (!adminId) return false;
  const candidates = await listManualTransferCandidates(shop, source);
  return candidates.some((candidate) => candidate.admin_id === adminId);
}

export const isOnlineHandoffCandidate = isManualTransferCandidate;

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
  listAutoAssignableAdmins,
  listManualTransferCandidates,
  isManualTransferCandidate,
  isManualTransferEligible,
  isOnlineHandoffCandidate,
  isAutoAssignableAdmin,
  selectAutoAssignableAdminIds,
  selectManualTransferAdminIds,
  filterAssignmentTeamIds,
};
