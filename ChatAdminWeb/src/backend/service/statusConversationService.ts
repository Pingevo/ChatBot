// statusConversationService — เก็บสถานะแชทจริง แยกจาก conversations ที่ถูก dump ทุก 2 วิ
// ⚡ Phase 2J — กัน sellcenter dump ทับข้อมูลที่เราเขียน (assigned_to, status, closed_at, etc.)
//
// collection: status_conversation (จริง — ใช้กับ /tickets เท่านั้น)
//   ส่วน test_status_conversation ใช้กับหน้า test (test-assignment, shadowbot, replay-compare, test-chat)
// key: conversation_id (unique)
//
// fields ที่ย้ายมา:
//   - assigned_to, assigned_at, assignment_mode_used
//   - status (bot/handoff/closed — เขียนโดยระบบเราเท่านั้น)
//   - closed_at, closed_by, close_count
//   - pinned, topic, item_ids
//   - updated_at
import { Document } from "mongodb";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { logAdminEvent } from "./adminLogService";
import { closeHistoryService } from "./closeHistoryService";
import type { ConversationStatus, ProblemCategory } from "./conversationService";

export interface StatusConversationDoc {
  conversation_id: string;
  // assignment
  assigned_to?: string | null;
  assigned_at?: Date | null;
  assignment_mode_used?: string;
  // status (admin-owned — ไม่โดน dump ทับ)
  // null ได้ใน storage จริง (topic-only doc ที่มี status:null) — init CAS ต้อง match ทั้งคู่
  status?: ConversationStatus | null;
  // close tracking
  closed_at?: Date | null;
  closed_by?: string | null;
  close_count?: number;
  // ⚡ pending backlog — handoff แล้วหา admin ไม่ได้ → รอ manual distributor จ่าย
  pending_assignment?: boolean;
  assignment_reason?: string | null;
  // other admin-owned fields
  pinned?: boolean;
  pinned_by_admin_ids?: string[];
  tag_ids?: string[];
  topic?: string;
  item_ids?: string[];
  // ⚡ inbound lifecycle — message_id ของ inbound event ที่ชนะ CAS
  //   (loser/retry เทียบ identity แล้ว settle audit แบบ idempotent ได้)
  inbound_reopen_event_id?: string;
  // ⚡ handoff transition truth — เขียนใน commit CAS เดียวกัน (ไม่มี pending-settlement phase):
  //   handoff_event_id = dedupe identity ของ side-effect emissions (audit/reopen stamp)
  //   handoff_reopened = fenced truth (commit apply ⟹ prior ปิดจริง)
  //   handoff_actor/handoff_reason = transition attribution — caller ใดก็ emit ได้ถูกต้อง
  handoff_event_id?: string | null;
  handoff_reopened?: boolean;
  handoff_actor?: string | null;
  handoff_reason?: string | null;
  // ⚡ Phase 2B.6 — claim episode transport + explicit admin outcome:
  //   active_claim_episode_id = open Python claim episode (bot-handoff POST เขียน;
  //     applyClaimOutcome clear) — ห้ามเขียนลง raw conversations (dump ทับทุก 2 วิ)
  //   claim_outcome = terminal command ต่อ episode — immutable เมื่อ set แล้ว
  //   bot_claim_info/bot_handoff_* = claim metadata (ย้ายจาก raw conversations)
  active_claim_episode_id?: string | null;
  claim_outcome?: {
    episode_id: string;
    outcome: "resolved" | "cancelled";
    actor_id: string;
    occurred_at: Date;
  } | null;
  bot_claim_info?: Record<string, unknown> | null;
  bot_handoff_at?: Date | null;
  bot_handoff_reason?: string | null;
  updated_at: Date;
}

/** ดึง meta ของ conversation — คืน null ถ้าไม่มี */
export async function getMeta(conversationId: string): Promise<StatusConversationDoc | null> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  return coll.findOne({ conversation_id: conversationId });
}

/** ดึง meta หลายอันพร้อมกัน — คืน Map<conversation_id, meta> */
export async function getMetaMap(conversationIds: string[]): Promise<Map<string, StatusConversationDoc>> {
  if (conversationIds.length === 0) return new Map();
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const docs = await coll.find({ conversation_id: { $in: conversationIds } }).toArray();
  return new Map(docs.map((d) => [d.conversation_id, d]));
}

/** ปักหมุดแชทส่วนตัวหรือทุกคนใน admin-owned status โดยไม่แก้ imported conversation */
export async function setConversationPin(
  conversationId: string,
  adminId: string,
  visibility: "private" | "everyone",
  pinned: boolean,
): Promise<void> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const filter = { conversation_id: conversationId };
  const updated_at = new Date();
  if (visibility === "everyone") {
    await coll.updateOne(filter, { $set: { pinned, updated_at } }, { upsert: true });
  } else if (pinned) {
    await coll.updateOne(filter, { $addToSet: { pinned_by_admin_ids: adminId }, $set: { updated_at } }, { upsert: true });
  } else {
    await coll.updateOne(filter, { $pull: { pinned_by_admin_ids: adminId }, $set: { updated_at } });
  }
}

/** ติด/ถอดแท็กแชทใน admin-owned status — idempotent ($addToSet/$pull) ไม่แก้ imported conversation */
export async function setConversationTag(conversationId: string, tagId: string, on: boolean): Promise<void> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const filter = { conversation_id: conversationId };
  const updated_at = new Date();
  if (on) await coll.updateOne(filter, { $addToSet: { tag_ids: tagId }, $set: { updated_at } }, { upsert: true });
  else await coll.updateOne(filter, { $pull: { tag_ids: tagId }, $set: { updated_at } });
}

/** ถอดแท็กที่คนติดทั้งหมดของแชท — ไม่สร้าง doc ใหม่ */
export async function clearConversationTags(conversationId: string): Promise<void> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  await coll.updateOne({ conversation_id: conversationId }, { $set: { tag_ids: [], updated_at: new Date() } });
}

/** upsert meta — ใช้สำหรับเขียน field ของเรา */
async function upsertMeta(conversationId: string, fields: Partial<StatusConversationDoc>): Promise<void> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  await coll.updateOne(
    { conversation_id: conversationId },
    { $set: { ...fields, updated_at: new Date() } },
    { upsert: true }
  );
}

/** อัปเดต status + assigned_to
 *  assignedTo มี 3 ความหมายชัดเจน:
 *    - undefined → ไม่แตะ owner เดิม
 *    - null      → ล้าง current ownership (ไม่ลบ audit/history)
 *    - string    → ตั้ง owner ใหม่
 */
export async function updateStatus(
  conversationId: string,
  status: ConversationStatus,
  assignedTo?: string | null,
  actor?: string
): Promise<boolean> {
  const fields: Partial<StatusConversationDoc> = { status };
  if (assignedTo === null) {
    fields.assigned_to = null;
    fields.assigned_at = null;
  } else if (assignedTo !== undefined) {
    fields.assigned_to = assignedTo;
    fields.assigned_at = new Date();
  }
  await upsertMeta(conversationId, fields);
  if (actor) {
    const actionMap: Record<ConversationStatus, string> = {
      open: "conversation.open",
      closed: "conversation.close",
      bot: "conversation.status_change",
      handoff: "conversation.handoff",
      resolved: "conversation.resolve",
      pending: "conversation.status_change",
    };
    await logAdminEvent({
      action_type: actionMap[status] as "conversation.open" | "conversation.close" | "conversation.handoff" | "conversation.resolve" | "conversation.status_change",
      actor,
      conversation_id: conversationId,
      metadata: { new_status: status, assigned_to: assignedTo },
    });
  }
  return true;
}

/** ปิดแชท — บันทึก closed_at, closed_by, close_count + close_history */
export async function closeConversation(opts: {
  conversationId: string;
  closedBy: string;
  reason: string;
  category: ProblemCategory;
  resolution: string;
  note?: string;
  shopId?: string;
  customerId?: string;
}): Promise<boolean> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const existing = await coll.findOne({ conversation_id: opts.conversationId });
  const closeCount = (existing?.close_count || 0) + 1;
  await upsertMeta(opts.conversationId, {
    status: "closed",
    closed_at: new Date(),
    closed_by: opts.closedBy,
    close_count: closeCount,
  });
  if (opts.shopId && opts.customerId) {
    await closeHistoryService.recordClose({
      conversationId: opts.conversationId,
      shopId: opts.shopId,
      customerId: opts.customerId,
      closedBy: opts.closedBy,
      reason: opts.reason,
      category: opts.category,
      resolution: opts.resolution,
      note: opts.note,
    });
  }
  await logAdminEvent({
    action_type: "conversation.close",
    actor: opts.closedBy,
    metadata: {
      conversation_id: opts.conversationId,
      reason: opts.reason,
      category: opts.category,
      close_count: closeCount,
    },
  });
  return true;
}

/** เปิดแชทใหม่ — ล้าง closed_at + บันทึก reopen history
 *  ⚡ Phase 2N — targetStatus: "handoff" (default, แอดมินเปิด) หรือ "bot" (บอท reopen ตอนลูกค้าทักกลับมา)
 */
export async function reopenConversation(opts: {
  conversationId: string;
  reopenedBy: string;
  reopenReason?: string;
  assignedTo?: string;
  targetStatus?: "handoff" | "bot";
}): Promise<boolean> {
  const targetStatus = opts.targetStatus || "handoff";
  const fields: Partial<StatusConversationDoc> = {
    status: targetStatus,
    closed_at: null,
  };
  if (opts.assignedTo !== undefined) {
    fields.assigned_to = opts.assignedTo;
    fields.assigned_at = new Date();
  } else if (targetStatus === "bot") {
    // ⚡ bot reopen → เคลียร์ assigned_to ด้วย (ปล่อยให้บอทตอบ)
    fields.assigned_to = null;
  }
  await upsertMeta(opts.conversationId, fields);
  await closeHistoryService.recordReopen({
    conversationId: opts.conversationId,
    reopenedBy: opts.reopenedBy,
    reopenReason: opts.reopenReason,
  });
  await logAdminEvent({
    action_type: "conversation.open",
    actor: opts.reopenedBy,
    metadata: {
      conversation_id: opts.conversationId,
      reopen_reason: opts.reopenReason,
      assigned_to: opts.assignedTo,
      new_status: targetStatus,
    },
  });
  return true;
}

/** ⚡ Phase 2B.2 — handoff outcome fenced writer (commit point เดียว)
 *  adminId != null → assigned commit: status:handoff + owner + pending clear + close residue clear
 *  adminId == null → queued commit: status:handoff + assigned_to:null + pending_assignment:true
 *
 *  fence (committed ⟹ real transition — no-op commit ห้ามเกิด กัน event identity หมุน):
 *    - direct           → {assigned_to ∈ {expectedOwner, null, missing}} — reassign ได้ถ้า owner ไม่เปลี่ยน
 *    - expectedOwner    → {assigned_to:expectedOwner, status:closed|resolved} — retained re-assert เฉพาะตอนยังปิด
 *    - unowned          → {assigned_to null|missing} — กันทับผู้ชนะที่ commit ก่อน
 *    - queued commit    → +{pending_assignment≠true} — ที่ queued อยู่แล้ว → miss → converge
 *
 *  transition truth เขียนใน CAS เดียวกัน (ไม่มี pending-settlement phase —
 *  emissions เป็น eid-idempotent: emit หลัง commit + re-emit บน converge ใดๆ):
 *    handoff_event_id (dedupe identity), handoff_reopened (fenced truth),
 *    handoff_actor/handoff_reason (attribution — caller ใดก็ emit ได้ถูกต้อง)
 *
 *  คืน {committed, doc} — doc = after-doc (null = CAS miss); error อื่น → throw
 */
export async function commitHandoffState(opts: {
  conversationId: string;
  adminId: string | null;
  expectedOwner?: string | null;
  direct?: boolean;
  mode?: string;
  reason?: string;
  callerReason?: string;
  actor?: string;
  eventId?: string;
  reopened?: boolean;
  // ⚡ 2B.6 — claim episode fence (atomic กับ ownership write เดียวกัน):
  //   มีค่า → commit เฉพาะเมื่อ episode นั้นยังเปิดอยู่จริงและไม่มี terminal
  //   outcome ของมัน — ปิด TOCTOU ระหว่าง claim metadata gate กับ ownership CAS
  expectedClaimEpisodeId?: string;
}): Promise<{ committed: boolean; doc: StatusConversationDoc | null }> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const unowned = [{ assigned_to: null }, { assigned_to: { $exists: false } }];
  let fence: Document;
  if (opts.direct) {
    // reassign command — claim iff owner ยังเป็น expectedOwner หรือยังว่าง
    fence = {
      conversation_id: opts.conversationId,
      $or: opts.expectedOwner != null
        ? [{ assigned_to: opts.expectedOwner }, ...unowned]
        : unowned,
    };
  } else if (opts.expectedOwner != null) {
    // retained-owner re-assert
    fence = { conversation_id: opts.conversationId, assigned_to: opts.expectedOwner };
  } else {
    // unowned claim — queued target กัน no-op commit บน conv ที่ queued อยู่แล้ว
    fence = { conversation_id: opts.conversationId, $or: unowned };
    if (opts.adminId == null) fence.pending_assignment = { $ne: true };
  }
  // caller อ่านว่า conv ปิดอยู่ → commit เฉพาะตอน status ยัง closed/resolved จริง
  //   → handoff_reopened persist เป็น true ได้ก็ต่อเมื่อ prior ปิดจริง (flag = truth ไม่ใช่ stale read)
  if (opts.reopened === true) fence.status = { $in: ["closed", "resolved"] };
  // ⚡ 2B.6 — claim handoff: ownership commit ต้อง atomic กับ episode still-open
  //   (terminalize หรือ episode ใหม่แทรกก่อน CAS → miss → caller classify verdict)
  if (opts.expectedClaimEpisodeId) {
    fence.active_claim_episode_id = opts.expectedClaimEpisodeId;
    fence["claim_outcome.episode_id"] = { $ne: opts.expectedClaimEpisodeId };
  }
  const now = new Date();
  const transition = {
    handoff_event_id: opts.eventId ?? null,
    handoff_reopened: opts.reopened === true,
    handoff_actor: opts.actor ?? null,
    handoff_reason: opts.callerReason ?? null,
  };
  const set: Partial<StatusConversationDoc> = opts.adminId != null
    ? {
        status: "handoff",
        assigned_to: opts.adminId,
        assigned_at: now,
        assignment_mode_used: opts.mode || "handoff",
        assignment_reason: opts.reason ?? null,
        pending_assignment: false,
        closed_at: null,
        closed_by: null,
        ...transition,
        updated_at: now,
      }
    : {
        status: "handoff",
        assigned_to: null,
        assigned_at: null,
        pending_assignment: true,
        assignment_reason: opts.reason || "no_available_admin",
        closed_at: null,
        closed_by: null,
        ...transition,
        updated_at: now,
      };
  try {
    const doc = await coll.findOneAndUpdate(
      fence,
      { $set: { conversation_id: opts.conversationId, ...set } },
      { upsert: !opts.expectedClaimEpisodeId, returnDocument: "after" }
    );
    return { committed: Boolean(doc), doc: (doc as StatusConversationDoc | null) ?? null };
  } catch (e) {
    if ((e as { code?: number })?.code === 11000) return { committed: false, doc: null };
    throw e;
  }
}

/** ⚡ backlog distributor — assign ตรงให้ pending ticket (re-check ว่ายัง pending อยู่ กัน race) */
export async function assignPendingTicket(
  conversationId: string,
  agentId: string,
  actor: string,
  audit?: { batch_id: string; mode: string }
): Promise<boolean> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const result = await coll.findOneAndUpdate(
    { conversation_id: conversationId, pending_assignment: true, $or: [{ assigned_to: null }, { assigned_to: { $exists: false } }] },
    { $set: { assigned_to: agentId, assigned_at: new Date(), assignment_mode_used: "backlog_distributor", pending_assignment: false, updated_at: new Date() } },
    { returnDocument: "after" }
  );
  if (result) {
    await logAdminEvent({
      action_type: "chat_assigned",
      actor,
      target_admin_id: agentId,
      conversation_id: conversationId,
      metadata: { mode_used: "backlog_distributor", ...audit, before: { assigned_to: null, pending_assignment: true }, after: { assigned_to: agentId, pending_assignment: false } },
    });
  }
  return !!result;
}

// ── Inbound lifecycle command ────────────────────────────────────────────
// ⚡ single ownership owner สำหรับ external inbound writer hook:
//   writer persist message สำเร็จ → ยิง command นี้หลัง persist เท่านั้น
//   command self-fences — ยิงซ้ำ/ยิงทุก message ปลอดภัย (unchanged = no-op)
//
// guarantees:
//   - state transition = single-winner fenced CAS (authoritative)
//   - history/audit = idempotent convergence under retry/reconciliation
//     (ไม่ใช่ atomic transaction — crash โดยไม่มี retry → audit อาจขาด)
//   - initialization (missing/no-status meta) ≠ reopen — zero history/log
//   - side-effect owner เดียว = closeHistoryService.recordReopen
export interface InboundOwnershipEvent {
  conversationId: string;
  messageId: string;
  inboundAt: Date;
}
export type InboundTransitionOutcome = "initialized" | "reopened" | "unchanged";

export async function applyInboundOwnershipTransition(
  event: InboundOwnershipEvent
): Promise<InboundTransitionOutcome> {
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const now = new Date();

  let meta = await coll.findOne({ conversation_id: event.conversationId });
  if (!meta) {
    // missing meta → initialize authoritative bot state (unique conversation_id arbitrates races)
    try {
      await coll.insertOne({
        conversation_id: event.conversationId,
        status: "bot",
        assigned_to: null,
        updated_at: now,
      } as StatusConversationDoc);
      return "initialized";
    } catch (e) {
      if ((e as { code?: number })?.code !== 11000) throw e;
      // lost insert race → bounded re-read once, dispatch on the observed state (no loop)
      meta = await coll.findOne({ conversation_id: event.conversationId });
      if (!meta) return "unchanged"; // winner's doc vanished — fail closed
    }
  }

  const settleReopen = () => closeHistoryService.recordReopen({
    conversationId: event.conversationId,
    reopenedBy: "bot",
    reopenReason: "customer_inbound",
    messageId: event.messageId,
  });

  // doc exists but has no status (topic-only metadata) → initialize, preserve fields
  if (meta.status === undefined || meta.status === null) {
    const r = await coll.findOneAndUpdate(
      { conversation_id: event.conversationId, $or: [{ status: { $exists: false } }, { status: null }] },
      { $set: { status: "bot", assigned_to: null, updated_at: now } },
      { returnDocument: "after" }
    );
    return r ? "initialized" : "unchanged"; // CAS miss → someone else resolved it
  }

  if (meta.status === "closed" || meta.status === "resolved") {
    // stale/equal inbound → unchanged, zero write
    if (!(meta.closed_at instanceof Date && meta.closed_at < event.inboundAt)) return "unchanged";
    const r = await coll.findOneAndUpdate(
      {
        conversation_id: event.conversationId,
        status: { $in: ["closed", "resolved"] },
        closed_at: { $lt: event.inboundAt },
      },
      {
        $set: {
          status: "bot",
          assigned_to: null,
          assigned_at: null,
          closed_at: null,
          closed_by: null,
          pending_assignment: false,
          inbound_reopen_event_id: event.messageId,
          updated_at: now,
        },
      },
      { returnDocument: "after" }
    );
    if (r) {
      await settleReopen(); // failure propagates — state commits, retry converges audit
      return "reopened";
    }
    // CAS miss → bounded reconcile once: settle only if the winner committed THIS event
    const observed = await coll.findOne({ conversation_id: event.conversationId });
    if (observed?.status === "bot" && observed.inbound_reopen_event_id === event.messageId) {
      await settleReopen();
    }
    return "unchanged";
  }

  // bot + matching event id → committed winner whose audit may be missing → converge
  if (meta.status === "bot" && meta.inbound_reopen_event_id === event.messageId) {
    await settleReopen();
    return "unchanged";
  }

  // bot/open/handoff/pending/other → unchanged, zero write
  return "unchanged";
}

/** ⚡ Phase 2B.6 — claim handoff metadata + episode transport (owner เดียว)
 *  เขียน claim info + open episode_id ลง status_conversation — ห้ามเขียนลง
 *  raw conversations (dump ทับทุก 2 วิ):
 *    - claim request (มี episodeId): bot-handoff route เรียกเป็น gate **ก่อน**
 *      handoffToAdmin (stale/terminal ถูกปฏิเสธก่อนแตะ ownership; written ค่อย
 *      เข้า handoffToAdmin ซึ่งบังคับ atomic episode fence ซ้ำใน ownership CAS)
 *    - non-episode request (ไม่มี episodeId): เรียกหลัง ownership commit เพื่อ
 *      refresh bot_claim_info/bot_handoff_* อย่างเดียว ไม่แตะ episode/outcome
 *
 *  episodeId present → fenced atomic write (episode truth table):
 *    active==E ∧ outcome.ep≠E   → refresh metadata (same open episode retry)
 *    active null/missing ∧ outcome.ep≠E → open episode ใหม่ + clear outcome เดิม
 *        ใน atomic transition เดียว (episode supersede)
 *    outcome.ep==E              → terminal — fenced out (ห้าม reopen)
 *    active==E'≠E               → stale writer — fenced out (ห้ามทับ ep ใหม่)
 *  E11000 (upsert create race) → CAS อีกครั้งเดียวบน doc ของ winner — bounded,
 *    ไม่มี retry loop; fence re-evaluate truth เสมอ
 *  absent episode_id → metadata refresh อย่างเดียว ไม่แตะ episode/outcome
 *    (non-claim handoff path เดิม — transient-read safe)
 *
 *  result (2B.6 review-fix): fenced no-op ต้อง classify ไม่ใช่ silent success
 *    written          → write ผ่าน (insert/refresh/supersede)
 *    already_terminal → outcome.ep==E → terminal episode (persisted outcome คืนด้วย)
 *    stale_episode    → active=E'≠E — stale writer ห้ามรายงาน success
 *    anomalous        → throw (route คืน 503 retryable — ให้ retry converge) */
export type ClaimHandoffWriteResult = {
  status: "written" | "already_terminal" | "stale_episode";
  /** persisted terminal outcome — เฉพาะ already_terminal */
  claimOutcome?: StatusConversationDoc["claim_outcome"] | null;
};

export async function recordClaimHandoff(opts: {
  conversationId: string;
  claim?: Record<string, unknown> | null;
  reason?: string | null;
  episodeId?: string | null;
}): Promise<ClaimHandoffWriteResult> {
  const now = new Date();
  const fields: Partial<StatusConversationDoc> = {
    bot_handoff_at: now,
    bot_handoff_reason: opts.reason || "warranty_claim",
  };
  if (opts.claim && Object.keys(opts.claim).length > 0) {
    fields.bot_claim_info = opts.claim;
  }
  if (!opts.episodeId) {
    await upsertMeta(opts.conversationId, fields);
    return { status: "written" };
  }
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const filter = {
    conversation_id: opts.conversationId,
    "claim_outcome.episode_id": { $ne: opts.episodeId },
    $or: [
      { active_claim_episode_id: opts.episodeId },
      { active_claim_episode_id: null },
    ],
  };
  const update = {
    $set: {
      conversation_id: opts.conversationId,
      ...fields,
      active_claim_episode_id: opts.episodeId,
      claim_outcome: null,
      updated_at: now,
    },
  };
  let applied: StatusConversationDoc | null;
  try {
    applied = await coll.findOneAndUpdate(
      filter, update, { upsert: true, returnDocument: "after" });
  } catch (e) {
    if ((e as { code?: number })?.code !== 11000) throw e;
    // lost create race → winner's doc exists → single bounded CAS (fence ตัดสินอีกครั้ง)
    applied = await coll.findOneAndUpdate(filter, update, { returnDocument: "after" });
  }
  if (applied) return { status: "written" };
  // fenced out / upsert-insert null → bounded reread ครั้งเดียว classify จาก truth
  const cur = await coll.findOne({ conversation_id: opts.conversationId });
  if (cur?.claim_outcome?.episode_id === opts.episodeId) {
    return { status: "already_terminal", claimOutcome: cur.claim_outcome };
  }
  if (cur?.active_claim_episode_id === opts.episodeId) return { status: "written" };
  if (cur?.active_claim_episode_id) return { status: "stale_episode" };
  // fence ควรผ่านสำหรับ state นี้ — write ไม่ลง + อธิบายไม่ได้ → fail ให้ retry converge
  throw new Error("recordClaimHandoff: fenced write not persisted");
}

/** typed result ของ explicit admin claim outcome command */
export type ClaimOutcomeResult =
  | "applied"          // CAS ชนะ — outcome persist + episode cleared
  | "already_applied"  // outcome ของ episode นี้ commit ไปแล้ว (first terminal wins)
  | "stale_episode"    // active episode เปลี่ยนไปแล้ว — ห้ามจบ episode ใหม่
  | "no_active_claim"  // ไม่มี open claim episode ให้จบ
  | "invalid";         // input ไม่ผ่าน shape/enum

/** ⚡ Phase 2B.6 — explicit admin claim outcome (episode-scoped, idempotent)
 *  CAS fence {conversation_id, active_claim_episode_id: episodeId} → write
 *  claim_outcome + clear active episode atomically (single write)
 *  CAS miss → bounded reread once → classify จาก truth:
 *    outcome.episode_id === target  → already_applied (first terminal wins)
 *    active_claim_episode_id อื่นอยู่ → stale_episode
 *    อื่น → no_active_claim
 *  audit: logAdminEvent(eventId=episodeId) → dedupe exactly-once ต่อ episode
 *  ห้ามแตะ status/assigned_to — claim lifecycle ไม่ใช่ ownership */
export async function applyClaimOutcome(
  conversationId: string,
  opts: { episodeId: string; outcome: "resolved" | "cancelled"; actorId: string }
): Promise<{
  result: ClaimOutcomeResult;
  /** authoritative persisted outcome — applied/already_applied เท่านั้น */
  claimOutcome?: StatusConversationDoc["claim_outcome"] | null;
}> {
  const { episodeId, outcome, actorId } = opts;
  if (!conversationId || typeof episodeId !== "string" || !episodeId
      || (outcome !== "resolved" && outcome !== "cancelled")
      || typeof actorId !== "string" || !actorId) {
    return { result: "invalid" };
  }
  const coll = await getCollection<StatusConversationDoc>(COLLECTIONS.statusConversation);
  const now = new Date();
  const applied = await coll.findOneAndUpdate(
    {
      conversation_id: conversationId,
      active_claim_episode_id: episodeId,
      // first terminal wins — malformed {active:E, outcome:E} ก็ห้าม overwrite
      "claim_outcome.episode_id": { $ne: episodeId },
    },
    {
      $set: {
        claim_outcome: {
          episode_id: episodeId, outcome, actor_id: actorId, occurred_at: now,
        },
        active_claim_episode_id: null,
        updated_at: now,
      },
    },
    { returnDocument: "after" }
  );
  if (!applied) {
    const cur = await coll.findOne({ conversation_id: conversationId });
    const persisted = cur?.claim_outcome;
    if (persisted?.episode_id === episodeId) {
      // ⚡ audit convergence (2B.6 review-fix): commit ก่อน audit → crash ทิ้ง
      //   outcome ที่ persist แล้วโดยไม่มี audit; retry ต้อง emit audit ด้วย
      //   persisted identity (eventId=episodeId → E11000 dedupe exactly-once)
      //   — ห้ามใช้ actor/outcome ของ retry request (อาจ conflict)
      await logAdminEvent({
        action_type: "conversation.claim_outcome",
        actor: typeof persisted.actor_id === "string" && persisted.actor_id
          ? persisted.actor_id : actorId,
        conversation_id: conversationId,
        eventId: episodeId,
        metadata: { episode_id: episodeId, outcome: persisted.outcome },
      });
      return { result: "already_applied", claimOutcome: persisted };
    }
    if (cur?.active_claim_episode_id) return { result: "stale_episode" };
    return { result: "no_active_claim" };
  }
  await logAdminEvent({
    action_type: "conversation.claim_outcome",
    actor: actorId,
    conversation_id: conversationId,
    eventId: episodeId,
    metadata: { episode_id: episodeId, outcome },
  });
  return { result: "applied", claimOutcome: applied.claim_outcome };
}

export const statusConversationService = {
  setConversationPin,
  setConversationTag,
  clearConversationTags,
  getMeta,
  getMetaMap,
  updateStatus,
  closeConversation,
  reopenConversation,
  assignPendingTicket,
  commitHandoffState,
  applyInboundOwnershipTransition,
  recordClaimHandoff,
  applyClaimOutcome,
};
