// responseStats.ts — response metrics บน "customer turn" (event population เดียวกัน)
//
// measurement unit = customer turn (run ของ user msgs ต่อเนื่อง)
//   - turn_ts = user msg สุดท้ายของ run; turn เข้า period เมื่อ turn_ts ∈ [start,end)
//   - fetch เฉพาะ [start,end); open turn resolve ผ่าน probe bounded
//     [end, end+GRACE) — report freeze หลัง grace (post-grace events ไม่ถูกอ่าน)
//   - reply ปิด turn ได้ครั้งเดียว (first qualifying response); user msg ต่อ run ได้
//   → numerator/denominator มาจาก population เดียวกันเสมอ (rate ≤100 โดย contract)
import type { Collection, Document } from "mongodb";
import type { DashboardChatRow, DashboardReplyCounts } from "../../lib/types";

// ⚡ domain policy (user-approved Option B): post-end events ใน [end, end+24h)
//   เท่านั้นที่ resolve open turn — หลัง grace period report freeze
//   owner เดียว = ไฟล์นี้ (ไม่ใช่ env/config/flag)
export const RESPONSE_ATTRIBUTION_GRACE_MS = 24 * 60 * 60 * 1000;
// ⚡ probe batch bound — index-served {conversation_id,created_timestamp} per element;
//   500 ids/batch ~ lookup ขนาดหน้าเดียวของ list route, ไม่ใช่ N+1 (1 query pair/batch)
export const RESPONSE_PROBE_BATCH_SIZE = 500;

interface MsgRow {
  conversation_id: string;
  role: string;
  created_timestamp: Date;
  actor?: string;
  platform?: string;
  shop_id?: string;
  provider_message_id?: string;
  message_id?: string;
  reply_to_message_id?: string;
}

export type ObservedTurn = { timestamp: Date; platform?: string; seconds: number | null };

export function responseRate(answered: number, eligible: number): number | null {
  return eligible ? Math.round(1000 * answered / eligible) / 10 : null;
}

export function deliveredReplyFilter(adminOnly = false): Document {
  return {
    role: adminOnly ? "admin" : { $in: ["bot", "admin"] },
    $or: [
      { delivery_status: "sent" },
      { direction: "out", delivery_status: { $nin: ["internal", "failed"] }, provider_message_id: { $type: "string", $ne: "" } },
    ],
    ...(adminOnly ? { source: "admin", actor: { $type: "string", $ne: "" } } : {}),
  };
}

export interface ResponseStats {
  /** เฉลี่ยวินาทีของ first response ต่อ turn (เฉพาะ turn ที่ตอบแล้ว) */
  avgResponseSeconds: number;
  /** eligible customer turns ใน period (turn_ts ∈ [start,end), รวมที่ยังไม่ตอบ) */
  totalTurns: number;
  /** turns ที่มี qualifying response แล้ว (แม้ reply จะหลัง end) */
  answeredTurns: number;
  /** answeredTurns ที่ first response ≤10 นาที */
  within10minTurns: number;
  within12hTurns: number;
  eligible10minTurns: number;
  eligible12hTurns: number;
  botAnsweredConversations: number;
  chatRows: DashboardChatRow[];
  messagesReceived: number;
  replies: DashboardReplyCounts;
  firstResponses: { human: number; bot: number; bot_reviewed: number; unknown: number };
  firstResponseAverageSeconds: Record<keyof ResponseStats["firstResponses"], number | null>;
  /** per-admin breakdown ตาม first-reply actor (historical responder) */
  perAdmin: Map<string, { avgSeconds: number; within10min: number; within12h: number; total: number }>;
}

/**
 * @param msgColl   messages collection
 * @param start     ต้น period (optional) — fetch bound: อ่านเฉพาะ msgs ≥ start
 * @param end       ปลาย period (optional) — attribution + probe bound
 *                  (turn ที่ turn_ts < end นับใน period นี้; open turn resolve ได้เฉพาะ
 *                  events ใน [end, end+24h) — หลังนั้น freeze unanswered)
 * @param adminOnly ถ้า true ให้เฉพาะ role=admin เป็น qualifying response
 *                  (สำหรับ endpoint ที่ติด label "ตอบกลับของแอดมิน")
 */
export async function computeResponseStats(
  msgColl: Collection<Document>,
  opts: { start?: Date | null; end?: Date | null; adminOnly?: boolean; outboundOperations?: Collection<Document>; observeTurn?: (turn: ObservedTurn) => void; includeChatRows?: boolean; observeMessage?: (timestamp: Date, direction: "in" | "out") => void; replySource?: "zaapi_history" }
): Promise<ResponseStats> {
  const { start, end, adminOnly = false } = opts;

  // bounded fetch — อ่านเฉพาะ [start,end); turn ที่ค้างถึง end resolve ด้วย
  // batched probe [end, graceEnd) ไม่ใช่อ่านทุก msg ถึงปัจจุบัน
  const range: Record<string, Date> = {};
  if (start) range.$gte = start;
  if (end) range.$lt = end;
  const tsFilter = Object.keys(range).length ? { created_timestamp: range } : {};
  const useZaapiHistory = opts.replySource === "zaapi_history";
  const replyFilter = useZaapiHistory
    ? { direction: "out", delivery_status: { $nin: ["internal", "failed"] } }
    : deliveredReplyFilter(adminOnly);
  const proj = { conversation_id: 1, created_timestamp: 1, actor: 1, platform: 1, shop_id: 1, role: 1, message_id: 1, reply_to_message_id: 1, provider_message_id: 1, _id: 0 };

  const operationReplies = (bounds: Record<string, Date>, conversations?: string[]) =>
    !useZaapiHistory && opts.outboundOperations
      ? opts.outboundOperations.find({
          state: "sent", ...(adminOnly ? { "attribution.kind": "human" } : {}),
          ...(Object.keys(bounds).length ? { updated_at: bounds } : {}),
          ...(conversations ? { conversation_id: { $in: conversations } } : {}),
        }).project({ conversation_id: 1, updated_at: 1, provider_message_id: 1, attribution: 1, shop_id: 1 }).toArray()
      : Promise.resolve([] as Document[]);
  const [userDocs, replyDocs, operationDocs] = await Promise.all([
    msgColl.find({ ...(useZaapiHistory ? { direction: "in" } : { role: "user", direction: { $ne: "out" } }), ...tsFilter }).project(proj).toArray(),
    msgColl.find({ ...replyFilter, ...tsFilter }).project({ ...proj, source: 1 }).toArray(),
    operationReplies(range),
  ]);
  const userMsgs = userDocs as unknown as MsgRow[];
  const replyMsgs = replyDocs as unknown as (MsgRow & { source?: string })[];

  type Ev = { ts: number; isUser: boolean; actor?: string; reviewer?: string; platform?: string; shopId?: string; kind?: "human" | "bot" | "bot_reviewed" | "unknown"; providerId?: string; messageId?: string; replyTo?: string };
  const eventsByConv = new Map<string, Ev[]>();
  const push = (convId: string, ev: Ev) => {
    const arr = eventsByConv.get(convId);
    if (arr) arr.push(ev);
    else eventsByConv.set(convId, [ev]);
  };
  for (const u of userMsgs) push(u.conversation_id, { ts: u.created_timestamp.getTime(), isUser: true, platform: u.platform, shopId: u.shop_id, messageId: u.message_id });
  const operationKeys = new Set(operationDocs.map((r) => r.conversation_id + ":" + (r.provider_message_id ?? "shp_" + String(r._id).slice(0, 40))));
  const matchedMessages = new Map<string, typeof replyMsgs[number]>();
  for (const r of replyMsgs) {
    const key = r.conversation_id + ":" + (r.provider_message_id ?? r.message_id);
    if (operationKeys.has(key)) {
      matchedMessages.set(key, r);
      continue;
    }
    push(r.conversation_id, { ts: r.created_timestamp.getTime(), isUser: false, actor: r.actor, kind: r.role === "bot" ? "bot" : r.source === "admin" && r.actor ? "human" : "unknown", providerId: r.provider_message_id ?? r.message_id, replyTo: r.reply_to_message_id });
  }

  for (const r of operationDocs) {
    const providerId = r.provider_message_id ?? "shp_" + String(r._id).slice(0, 40);
    const matched = matchedMessages.get(r.conversation_id + ":" + providerId);
    const kind = r.attribution?.kind ?? (matched?.role === "bot" ? "bot" : matched?.source === "admin" && matched.actor ? "human" : "unknown");
    push(r.conversation_id, {
      ts: r.updated_at.getTime(), isUser: false, kind,
      actor: kind === "human" ? r.attribution?.actor ?? matched?.actor : undefined,
      reviewer: kind === "bot_reviewed" ? r.attribution?.actor : undefined,
      replyTo: r.attribution?.inbound_message_id ?? matched?.reply_to_message_id,
      providerId,
    });
  }

  const firstResponses = { human: 0, bot: 0, bot_reviewed: 0, unknown: 0 };
  const totalSecondsByKind = { ...firstResponses };
  const replies = { ...firstResponses };
  const chatRows: DashboardChatRow[] = [];
  let messagesReceived = 0;
  let totalDiff = 0;
  let totalTurns = 0;
  let answeredTurns = 0;
  let within10minTurns = 0;
  let within12hTurns = 0;
  let eligible10minTurns = 0;
  let eligible12hTurns = 0;
  const now = useZaapiHistory && end ? Math.min(Date.now(), +end) : Date.now();
  const botConversations = new Set<string>();
  const recordTurn = (turnTs: number, platform: string | undefined, seconds: number | null) => {
    totalTurns++;
    const age = (now - turnTs) / 1000;
    if (seconds !== null || age >= 600) eligible10minTurns++;
    if (seconds !== null || age >= 43200) eligible12hTurns++;
    opts.observeTurn?.({ timestamp: new Date(turnTs), platform, seconds });
  };
  const perAdmin = new Map<string, { sum: number; count: number; within10min: number; within12h: number }>();
  const openRuns: { conv: string; turnTs: number; platform?: string; inboundIds: Set<string>; seenReplies: Set<string> }[] = [];

  const closeTurn = (replyTs: number, turnTs: number, platform: string | undefined, kind: NonNullable<Ev["kind"]>, actor?: string) => {
    firstResponses[kind]++;
    answeredTurns++;
    const diffSec = (replyTs - turnTs) / 1000;
    recordTurn(turnTs, platform, diffSec);
    totalDiff += diffSec;
    totalSecondsByKind[kind] += diffSec;
    if (diffSec <= 43200) within12hTurns++;
    if (diffSec <= 600) within10minTurns++;
    if (actor) {
      const a = perAdmin.get(actor) || { sum: 0, count: 0, within10min: 0, within12h: 0 };
      a.sum += diffSec;
      a.count++;
      if (diffSec <= 600) a.within10min++;
      if (diffSec <= 43200) a.within12h++;
      perAdmin.set(actor, a);
    }
  };

  for (const [conv, events] of eventsByConv) {
    // tie-break: user ก่อน reply ที่ ts เดียวกัน (turn ยังไม่ปิดจนกว่า user run จบ)
    events.sort((a, b) => a.ts - b.ts || Number(b.isUser) - Number(a.isUser) || Number(b.kind === "bot_reviewed") - Number(a.kind === "bot_reviewed"));
    let turnTs = -1;
    let platform: string | undefined;
    const seenReplies = new Set<string>();
    const inboundIds = new Set<string>();
    const seenInbound = new Set<string>();
    let received = 0;
    let latestInbound = -Infinity;
    let latestOutbound = -Infinity;
    let shopId: string | undefined;
    const chatReplies = { human: 0, bot: 0, bot_reviewed: 0, unknown: 0 };
    const admins = new Map<string, DashboardChatRow["admins"][number]>();
    for (const ev of events) {
      if (ev.isUser) {
        if (ev.messageId) {
          if (seenInbound.has(ev.messageId)) continue;
          seenInbound.add(ev.messageId);
          inboundIds.add(ev.messageId);
        }
        received++;
        latestInbound = ev.ts;
        messagesReceived++;
        opts.observeMessage?.(new Date(ev.ts), "in");
        shopId = ev.shopId ?? shopId;
        platform = ev.platform;
        turnTs = ev.ts; // user msg ต่อเนื่อง = extend run เดิม (turn_ts = user ล่าสุด)
        continue;
      }
      if (ev.providerId) {
        if (seenReplies.has(ev.providerId)) continue;
        seenReplies.add(ev.providerId);
      }
      latestOutbound = ev.ts;
      opts.observeMessage?.(new Date(ev.ts), "out");
      const kind = ev.kind ?? "unknown";
      replies[kind]++;
      chatReplies[kind]++;
      const adminId = kind === "human" ? ev.actor : ev.reviewer;
      if (opts.includeChatRows && adminId) {
        const admin = admins.get(adminId) ?? { admin_id: adminId, messages: 0, reviewed_messages: 0 };
        if (kind === "human") admin.messages++;
        else admin.reviewed_messages++;
        admins.set(adminId, admin);
      }
      if (ev.kind === "bot" || ev.kind === "bot_reviewed") botConversations.add(conv);
      if (turnTs < 0 || (ev.replyTo && !inboundIds.has(ev.replyTo))) continue; // reply ก่อน user msg แรกที่เห็น — turn ของ period ก่อนหน้า
      const ts = turnTs;
      turnTs = -1; // first qualifying reply ปิด turn — reply ถัดไปไม่ถูกนับ
      closeTurn(ev.ts, ts, platform, ev.kind ?? "unknown", ev.kind === "human" ? ev.actor : undefined);
      inboundIds.clear();
    }
    if (opts.includeChatRows && received) {
      chatRows.push({ conversation_id: conv, platform, shop_id: shopId, messages_received: received, latest_inbound_at: new Date(latestInbound).toISOString(), latest_inbound_answered: latestOutbound > latestInbound ? 1 : 0, replies: chatReplies, admins: [...admins.values()] });
    }
    // run ค้างถึง end → หนึ่ง turn; resolve ผลด้วย post-end probe (≤ open convs)
    if (turnTs >= 0) {
      if (end && !useZaapiHistory) openRuns.push({ conv, turnTs, platform, inboundIds, seenReplies });
      else recordTurn(turnTs, platform, null);
    }
  }

  // open-run resolution — first post-end event ต่อ conv ภายใน grace [end, end+24h):
  //   user ก่อน/เท่ากัน reply → run ต่อ → turn ย้าย period ถัดไป (ไม่นับ period นี้)
  //   reply ก่อน/ไม่มี user → ปิด turn นี้ด้วย reply นั้น; ไม่มี event → ค้าง unanswered
  //   events ≥ graceEnd ไม่ถูก fetch เลย → historical period freeze หลัง grace
  if (end && openRuns.length > 0) {
    const graceEnd = new Date(end.getTime() + RESPONSE_ATTRIBUTION_GRACE_MS);
    for (let i = 0; i < openRuns.length; i += RESPONSE_PROBE_BATCH_SIZE) {
      const batch = openRuns.slice(i, i + RESPONSE_PROBE_BATCH_SIZE);
      const probeBase = {
        conversation_id: { $in: batch.map((o) => o.conv) },
        created_timestamp: { $gte: end, $lt: graceEnd },
      };
      const [firstUsers, firstReplies, firstOperations] = await Promise.all([
        msgColl.aggregate<{ _id: string; ts: Date }>([
          { $match: { ...probeBase, role: "user", direction: { $ne: "out" } } },
          { $group: { _id: "$conversation_id", ts: { $min: "$created_timestamp" } } },
        ]).toArray(),
        msgColl.aggregate<{ _id: string; ts: Date; actor?: string; role?: string; source?: string }>([
          { $match: { ...probeBase, ...replyFilter } },
          { $sort: { created_timestamp: 1 } },
          { $group: { _id: "$conversation_id", ts: { $first: "$created_timestamp" }, actor: { $first: "$actor" }, role: { $first: "$role" }, source: { $first: "$source" } } },
        ]).toArray(),
        operationReplies(probeBase.created_timestamp, probeBase.conversation_id.$in),
      ]);
      const userById = new Map(firstUsers.map((r) => [r._id, r.ts.getTime()]));
      const replyById = new Map(firstReplies.map((r) => [r._id, r]));
      const operationById = new Map<string, Document>();
      const openById = new Map(batch.map((turn) => [turn.conv, turn]));
      for (const reply of firstOperations) {
        const turn = openById.get(reply.conversation_id);
        if (!turn || (reply.attribution?.inbound_message_id && !turn.inboundIds.has(reply.attribution.inbound_message_id))) continue;
        if (turn.seenReplies.has(reply.provider_message_id ?? "shp_" + String(reply._id).slice(0, 40))) continue;
        const current = operationById.get(reply.conversation_id);
        if (!current || +reply.updated_at < +current.updated_at) operationById.set(reply.conversation_id, reply);
      }
      for (const o of batch) {
        const uT = userById.get(o.conv);
        const r = replyById.get(o.conv);
        const operation = operationById.get(o.conv);
        const replyTs = Math.min(r ? +r.ts : Infinity, operation ? +operation.updated_at : Infinity);
        if (uT !== undefined && uT <= replyTs) continue; // user ก่อน/เท่ากัน → run ต่อ → ย้าย period
        if (operation && +operation.updated_at === replyTs) {
          closeTurn(+operation.updated_at, o.turnTs, o.platform, operation.attribution?.kind ?? "unknown", operation.attribution?.kind === "human" ? operation.attribution.actor : undefined);
        } else if (r) {
          closeTurn(+r.ts, o.turnTs, o.platform, r.role === "bot" ? "bot" : r.source === "admin" && r.actor ? "human" : "unknown", r.actor);
        }
        else recordTurn(o.turnTs, o.platform, null);
      }
    }
  }

  const perAdminResult = new Map<string, { avgSeconds: number; within10min: number; within12h: number; total: number }>();
  for (const [adminId, a] of perAdmin) {
    perAdminResult.set(adminId, {
      avgSeconds: a.count > 0 ? a.sum / a.count : 0,
      within10min: a.within10min,
      within12h: a.within12h,
      total: a.count,
    });
  }

  return {
    avgResponseSeconds: answeredTurns > 0 ? totalDiff / answeredTurns : 0,
    totalTurns,
    answeredTurns,
    within10minTurns,
    within12hTurns,
    eligible10minTurns,
    eligible12hTurns,
    botAnsweredConversations: botConversations.size,
    chatRows,
    replies,
    messagesReceived,
    firstResponses,
    firstResponseAverageSeconds: {
      human: firstResponses.human ? totalSecondsByKind.human / firstResponses.human : null,
      bot: firstResponses.bot ? totalSecondsByKind.bot / firstResponses.bot : null,
      bot_reviewed: firstResponses.bot_reviewed ? totalSecondsByKind.bot_reviewed / firstResponses.bot_reviewed : null,
      unknown: firstResponses.unknown ? totalSecondsByKind.unknown / firstResponses.unknown : null,
    },
    perAdmin: perAdminResult,
  };
}
