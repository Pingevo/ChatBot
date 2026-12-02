// GET /api/stats/dashboard — top-line KPI cards + daily trend + platform/topic breakdown.
// Phase 4: ใช้ MongoDB aggregation สด แทน load-all + filter ใน memory
// Query: range = daily (default) | weekly | monthly | yearly | all
import { NextRequest } from "next/server";
import type { DashboardChatReport } from "@/lib/types";
import { auth } from "@/backend/service/authService";
import { requirePageAccess } from "@/backend/middleware/authorize";
import { json } from "@/backend/lib/http";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";
import { computeResponseStats, responseRate } from "@/backend/lib/responseStats";
import { parseStatsRange, statsSeries, statsBucketId, statsAggKey } from "@/backend/lib/statsRange";

// ⚡ ป้องกัน Next.js cache — ต้องดึงข้อมูลสดทุกครั้ง
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(req: NextRequest) {
  const r = await requirePageAccess(req, "dashboard");
  if (!r.ok) return r.response;

  const url = new URL(req.url);
  const range = url.searchParams.get("range") || "daily";
  const requestedPage = Number(url.searchParams.get("chat_page"));
  const chatPage = Number.isSafeInteger(requestedPage) ? Math.max(1, requestedPage) : 1;
  const customStart = url.searchParams.get("start_date");
  const customEnd = url.searchParams.get("end_date");

  // custom date + range bounds — canonical parser เดียวกับ stats routes ทุกตัว
  const { start, end } = parseStatsRange(range, customStart, customEnd);

  // ⚡ debug log — เช็คว่า range ส่งมาถูกไหม + ช่วงเวลาที่คำนวณ
  console.log(`[dashboard] range=${range} customStart=${customStart || "-"} start=${start?.toISOString()} end=${end?.toISOString()}`);

  const convColl = await getCollection(COLLECTIONS.conversations);
  const msgColl = await getCollection(COLLECTIONS.messages);
  const ticketColl = await getCollection(COLLECTIONS.tickets);
  const statusColl = await getCollection(COLLECTIONS.statusConversation);

  // ⚡ ใช้ last_message_timestamp แทน created_at
  //   - last_message_timestamp = วันที่ข้อความล่าสุด → นับแชทที่มี activity จริงในช่วงเวลานั้น
  //   - created_at = วันที่เริ่มแชทครั้งแรก → ไม่นับแชทเก่าที่ทักวันนี้
  //   - last_message_timestamp มี index อยู่แล้ว → เร็วกว่า created_at (ไม่มี index)
  const TS_FIELD = "last_message_timestamp";
  const dateFilter = (field: string = TS_FIELD) => {
    const f: Record<string, unknown> = {};
    if (start) f.$gte = start;
    if (end) f.$lt = end;
    return Object.keys(f).length ? { [field]: f } : {};
  };

  // ownership อ่านจาก status_conversation เท่านั้น
  //   (raw conversations(_shp).status="open" ทั้งหมด + assigned_to/closed_at ถูก dump ทับ)
  //   canonical partition (mutually exclusive):
  //     closed     = meta status ∈ {closed,resolved} (assigned_to ที่ค้างไว้ = history ไม่ใช่ active)
  //     with_admin = meta status ∈ {handoff,open,pending} (human-owned + awaiting)
  //     bot        = ไม่มี meta | ไม่มี status | status="bot"
  //   bounded: meta-driven $lookup (status index → unique conversation_id index)
  //   + range match ใน pipeline — ไม่มี find({}) / id arrays
  const tsRange: Record<string, unknown> = {};
  if (start) tsRange.$gte = start;
  if (end) tsRange.$lt = end;
  const partitionAggPromise = statusColl.aggregate<{ _id: string | null; n: number }>([
    { $match: { status: { $in: ["handoff", "open", "pending", "closed", "resolved"] } } },
    { $lookup: { from: COLLECTIONS.conversations, localField: "conversation_id", foreignField: "conversation_id", as: "conv" } },
    { $unwind: "$conv" },
    ...(Object.keys(tsRange).length ? [{ $match: { "conv.last_message_timestamp": tsRange } }] : []),
    { $group: { _id: "$status", n: { $sum: 1 } } },
  ]).toArray();

  // ⚡ parallel — รัน aggregation ทั้งหมดพร้อมกัน + ใช้ helper แทน $lookup
  const [platformBreakdown, convTopics, ticketTopics, responseStats, activityConversations, partitionAgg, unreadCount, admins] = await Promise.all([
    // 1. Platform breakdown
    convColl.aggregate<{ _id: string; count: number }>([
      { $match: { ...dateFilter() } },
      { $group: { _id: "$platform", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]).toArray(),
    // 2a. Topic breakdown — conversations
    convColl.aggregate<{ _id: string; count: number }>([
      { $match: { ...dateFilter(), topic: { $exists: true, $nin: [null, ""] } } },
      { $group: { _id: "$topic", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]).toArray(),
    // 2b. Topic breakdown — tickets
    ticketColl.aggregate<{ _id: string; count: number }>([
      { $match: { ...dateFilter("created_at"), topic: { $exists: true, $nin: [null, ""] }, is_deleted: { $ne: true } } },
      { $group: { _id: "$topic", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]).toArray(),
    // Dashboard follows the mirrored message history and stops at the selected cutoff.
    computeResponseStats(msgColl, { start, end: new Date(Math.min(Date.now(), end ? +end : Infinity)), replySource: "zaapi_history", includeChatRows: true }),
    convColl.countDocuments({ ...dateFilter() }),
    // 5+6. ownership partition — meta status ∩ in-range convs (DB-side lookup)
    partitionAggPromise,
    // 8. Unread conversations (unread_count > 0)
    convColl.countDocuments({ unread_count: { $gt: 0 }, ...dateFilter() }),
    auth.listAdmins(),
  ]);

  // pivot partition: closed = {closed,resolved}; with_admin = {handoff,open,pending}
  let closedCount = 0;
  let withAdminCount = 0;
  for (const g of partitionAgg) {
    if (g._id === "closed" || g._id === "resolved") closedCount += g.n;
    else if (g._id === "handoff" || g._id === "open" || g._id === "pending") withAdminCount += g.n;
  }

  const { messagesReceived, replies, chatRows } = responseStats;
  const total = chatRows.length;
  const messagesSent = Object.values(replies).reduce((sum, count) => sum + count, 0);
  const names = new Map(admins.map((admin) => [admin.admin_id, admin.name || admin.username]));
  const adminRows = new Map<string, DashboardChatReport["admins"][number]>();
  const chatBreakdown = { bot_only: 0, human_only: 0, both: 0, unknown: 0 };
  let answeredChats = 0;
  let humanAnsweredChats = 0;
  for (const row of chatRows) {
    const bot = row.replies.bot + row.replies.bot_reviewed > 0;
    const human = row.replies.human > 0;
    answeredChats += row.latest_inbound_answered;
    if (human) humanAnsweredChats++;
    if (bot || human || row.replies.unknown > 0) {
      chatBreakdown[bot && human ? "both" : bot ? "bot_only" : human ? "human_only" : "unknown"]++;
    }
    for (const admin of row.admins) {
      const summary = adminRows.get(admin.admin_id) ?? {
        admin_id: admin.admin_id, name: names.get(admin.admin_id), chats: 0, messages: 0, reviewed_messages: 0,
      };
      if (admin.messages) summary.chats++;
      summary.messages += admin.messages;
      summary.reviewed_messages += admin.reviewed_messages;
      adminRows.set(admin.admin_id, summary);
    }
  }
  const pageSize = 25;
  const page = Math.min(chatPage, Math.max(1, Math.ceil(chatRows.length / pageSize)));
  const rows = chatRows.sort((a, b) => b.messages_received - a.messages_received || a.conversation_id.localeCompare(b.conversation_id))
    .slice((page - 1) * pageSize, page * pageSize);
  const labels = rows.length ? await convColl.find({ conversation_id: { $in: rows.map((row) => row.conversation_id) } })
    .project({ conversation_id: 1, to_name: 1, platform: 1, shop_id: 1 }).toArray() : [];
  const chats = new Map(labels.map((label) => [label.conversation_id, label]));
  const chatReport: DashboardChatReport = {
    inbound_chats: chatRows.length, answered_chats: answeredChats,
    waiting_chats: chatRows.length - answeredChats,
    human_answered_chats: humanAnsweredChats,
    chat_breakdown: chatBreakdown, replies,
    admins: [...adminRows.values()].sort((a, b) => b.messages - a.messages || a.admin_id.localeCompare(b.admin_id)),
    page, page_size: pageSize,
    rows: rows.map((row) => ({ ...row,
      customer_name: chats.get(row.conversation_id)?.to_name,
      platform: row.platform ?? chats.get(row.conversation_id)?.platform,
      shop_id: row.shop_id ?? chats.get(row.conversation_id)?.shop_id,
      admins: row.admins.map((admin) => ({ ...admin, name: names.get(admin.admin_id) })),
    })),
  };
  // Count conversations with recorded successful bot replies.
  const botAnsweredCount = responseStats.botAnsweredConversations;

  // ⚡ debug log ผลลัพธ์ KPI หลัก
  console.log(`[dashboard] inboundChats=${total} messagesReceived=${messagesReceived} messagesSent=${messagesSent}`);

  const topicMap = new Map<string, number>();
  for (const t of convTopics) topicMap.set(t._id, (topicMap.get(t._id) || 0) + t.count);
  for (const t of ticketTopics) topicMap.set(t._id, (topicMap.get(t._id) || 0) + t.count);

  // Recent conversation activity is grouped using the same Bangkok bounds as the cards.
  const trendSeries = statsSeries(range, start, end);
  const trendRows = await convColl.aggregate<{ _id: Record<string, number>; count: number }>([
    { $match: { ...dateFilter() } },
    { $group: { _id: statsBucketId("$last_message_timestamp", trendSeries.grain), count: { $sum: 1 } } },
    { $sort: { "_id.y": 1, "_id.m": 1, "_id.d": 1 } },
  ]).toArray();
  const trend = new Map(trendRows.map((row) => [statsAggKey(row._id, trendSeries.grain), row.count]));
  const dailyTrend = trendSeries.slots.length
    ? trendSeries.slots.map(({ key, label }) => ({ date: label, count: trend.get(key) ?? 0 }))
    : trendRows.filter((row) => row._id.y != null).map((row) => ({ date: String(row._id.y + 543), count: row.count }));

  // 5. Avg response time — ใช้ค่าจาก helper (คำนวณแล้วใน Promise.all ด้านบน)
  const avgResponseTime = responseStats.avgResponseSeconds
    ? Math.round(responseStats.avgResponseSeconds * 10) / 10
    : 0;

  const hasRealData = total > 0 || messagesReceived > 0 || messagesSent > 0;

  const result = {
    has_real_data: hasRealData,
    chat_report: chatReport,
    range,
    total_conversations: activityConversations,
    bot_answered: botAnsweredCount,
    with_admin: withAdminCount,
    closed: closedCount,
    unread_count: unreadCount,
    messages_received: messagesReceived,
    messages_sent: messagesSent,
    avg_response_time: avgResponseTime,
    response_rate: responseRate(answeredChats, total),
    first_responses: responseStats.firstResponses,
    first_response_average_seconds: responseStats.firstResponseAverageSeconds,
    platform_breakdown: platformBreakdown.map((p) => ({ platform: p._id || "unknown", count: p.count })),
    topic_breakdown: Array.from(topicMap.entries()).map(([topic, count]) => ({ topic, count })).sort((a, b) => b.count - a.count).slice(0, 10),
    daily_trend: dailyTrend,
    _debug: {
      range,
      customStart: customStart || null,
      start: start?.toISOString() || null,
      end: end?.toISOString() || null,
      activityConversations,
      inboundChats: total,
      messagesReceived,
      messagesSent,
      cached: false,
    },
  };
  return json(result);
}
