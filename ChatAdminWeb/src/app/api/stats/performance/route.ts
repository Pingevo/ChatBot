// GET /api/stats/performance — "ภาพรวม Performance" — Zaapi-style KPI grid
// Phase 4: ใช้ MongoDB aggregation สด
// Query: range = daily | weekly (default page) | monthly | yearly | all | custom dates
import { NextRequest } from "next/server";
import { requirePageAccess } from "@/backend/middleware/authorize";
import { json } from "@/backend/lib/http";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";
import { shopService } from "@/backend/service/shopService";
import { computeResponseStats, responseRate, type ObservedTurn } from "@/backend/lib/responseStats";
import {
  parseStatsRange, statsSeries, statsBucketId, statsAggKey,
  statsRangeLabel, statsCompareLabel,
} from "@/backend/lib/statsRange";
import type { Platform } from "@/backend/service/conversationService";

const PLATFORMS: Platform[] = ["shopee", "tiktok", "lazada"];


export async function GET(req: NextRequest) {
  const r = await requirePageAccess(req, "analytics");
  if (!r.ok) return r.response;

  const url = new URL(req.url);
  const range = url.searchParams.get("range") || "daily";
  const customStart = url.searchParams.get("start_date");
  const customEnd = url.searchParams.get("end_date");
  const { start: weekStart, end: weekEnd } = parseStatsRange(range, customStart, customEnd);
  const series = statsSeries(range, weekStart, weekEnd);

  const convColl = await getCollection(COLLECTIONS.conversations);
  const msgColl = await getCollection(COLLECTIONS.messages);
  const cutoff = new Date(Math.min(Date.now(), weekEnd ? +weekEnd : Infinity));
  const shops = await shopService.listShops();

  // chart slots derive จาก bounds — all → data-driven years
  let slots = series.slots;
  if (!slots.length) {
    const yearsAgg = await msgColl.aggregate<{ _id: number }>([
      { $match: { created_timestamp: { $type: "date" } } },
      { $group: { _id: { $year: { date: "$created_timestamp", timezone: "Asia/Bangkok" } } } },
      { $sort: { _id: 1 } },
    ]).toArray();
    slots = yearsAgg.map((y) => ({ key: `${y._id}`, label: `${y._id + 543}` }));
  }
  const dayLabels = slots.map((s) => s.label);

  const dateFilter = (field: string) => {
    const f: Record<string, unknown> = {};
    if (weekStart) f.$gte = weekStart;
    if (weekEnd) f.$lt = weekEnd;
    return Object.keys(f).length ? { [field]: f } : {};
  };

  // 1. Conversations per day (overall) — aggregation
  // bucket ตาม series grain (Bangkok timezone — contract เดียวกับ dashboard)
  const bucketId = statsBucketId("$created_at", series.grain);

  const convPerDayAgg = await convColl.aggregate<{ _id: Record<string, number>; count: number }>([
    { $match: { ...dateFilter("created_at") } },
    { $group: { _id: bucketId, count: { $sum: 1 } } },
    { $sort: { "_id.y": 1, "_id.m": 1, "_id.d": 1 } },
  ]).toArray();
  const convPerDayMap = new Map<string, number>();
  for (const d of convPerDayAgg) {
    convPerDayMap.set(statsAggKey(d._id, series.grain), d.count);
  }
  const conversationsPerDay = slots.map((s) => convPerDayMap.get(s.key) || 0);

  const inbound = { direction: "in" };
  const messageBuckets = { in: new Map<string, number>(), out: new Map<string, number>() };

  const customers = msgColl.aggregate<{
    _id: { customer: string | null; platform: string | null; conversation: string | null };
    first: Date; buckets: Record<string, number>[];
  }>([
    { $match: { ...inbound, created_timestamp: { $type: "date", $lt: cutoff } } },
    { $group: {
      _id: "$conversation_id",
      first: { $min: "$created_timestamp" },
      buckets: { $addToSet: { $cond: [
        weekStart ? { $gte: ["$created_timestamp", weekStart] } : true,
        statsBucketId("$created_timestamp", series.grain), null,
      ] } },
    } },
    { $lookup: {
      from: COLLECTIONS.conversations, localField: "_id", foreignField: "conversation_id", as: "conv",
    } },
    { $unwind: { path: "$conv", preserveNullAndEmptyArrays: true } },
    { $set: { customer: { $ifNull: ["$conv.customer_id", ""] }, channel: { $ifNull: ["$conv.platform", ""] } } },
    { $set: { identified: { $and: [{ $ne: ["$customer", ""] }, { $ne: ["$channel", ""] }] } } },
    { $group: {
      _id: {
        customer: { $cond: ["$identified", "$customer", null] },
        platform: { $cond: ["$identified", "$channel", null] },
        conversation: { $cond: ["$identified", null, "$_id"] },
      },
      first: { $min: "$first" },
      sets: { $push: "$buckets" },
    } },
    { $project: { first: 1, buckets: { $setDifference: [
      { $reduce: { input: "$sets", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } }, [null],
    ] } } },
    { $match: { "buckets.0": { $exists: true } } },
  ], { allowDiskUse: true }).toArray();

  const now = +cutoff;
  type Counts = { answered: number; seconds: number; eligible10: number; eligible12: number; within10: number; within12: number };
  const buckets = new Map<string, Counts>();
  const observeTurn = ({ timestamp, platform, seconds }: ObservedTurn) => {
    const key = series.keyOf(timestamp);
    const age = (now - +timestamp) / 1000;
    for (const group of [key, key + ":" + (platform ?? "")]) {
      const c = buckets.get(group) ?? { answered: 0, seconds: 0, eligible10: 0, eligible12: 0, within10: 0, within12: 0 };
      if (seconds !== null) {
        c.answered++;
        c.seconds += seconds;
        if (seconds <= 600) c.within10++;
        if (seconds <= 43200) c.within12++;
      }
      if (seconds !== null || age >= 600) c.eligible10++;
      if (seconds !== null || age >= 43200) c.eligible12++;
      buckets.set(group, c);
    }
  };
  const [customerRows, responseStats] = await Promise.all([
    customers,
    computeResponseStats(msgColl, { start: weekStart, end: cutoff, replySource: "zaapi_history", includeChatRows: true, observeTurn,
      observeMessage: (timestamp, direction) => {
        const key = series.keyOf(timestamp);
        const counts = messageBuckets[direction];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      },
    }),
  ]);
  const customerCounts = { new: 0, existing: 0, unidentified_conversations: 0 };
  const customerChannels = new Map<string, number>();
  for (const row of customerRows) {
    const { platform, customer } = row._id;
    if (customer === null || !platform) {
      customerCounts.unidentified_conversations++;
      continue;
    }
    customerCounts[weekStart && row.first < weekStart ? "existing" : "new"]++;
    for (const bucket of row.buckets) {
      const key = statsAggKey(bucket, series.grain) + ":" + platform;
      customerChannels.set(key, (customerChannels.get(key) ?? 0) + 1);
    }
  }

  // 8. Heatmap — messages by hour-of-day × day-of-week
  const heatmapAgg = await msgColl.aggregate<{
    _id: { hour: number; dow: number };
    count: number;
  }>([
    { $match: { ...inbound, created_timestamp: { ...(weekStart ? { $gte: weekStart } : {}), $lt: cutoff } } },
    {
      $group: {
        _id: {
          hour: { $floor: { $divide: [{ $hour: { date: "$created_timestamp", timezone: "Asia/Bangkok" } }, 3] } }, // 0-7 (3-hour buckets)
          dow: { $dayOfWeek: { date: "$created_timestamp", timezone: "Asia/Bangkok" } }, // 1=Sun..7=Sat
        },
        count: { $sum: 1 },
      },
    },
  ]).toArray();
  // dayOfWeek: 1=Sunday → map to col index: จ(1)=Mon..อา(7)=Sun
  // MongoDB dayOfWeek: 1=Sun, 2=Mon, ..., 7=Sat
  // cols = [จ, อ, พ, พฤ, ศ, ส, อา] = [Mon, Tue, Wed, Thu, Fri, Sat, Sun]
  const dowToCol = (dow: number): number => {
    // Mon=2→0, Tue=3→1, Wed=4→2, Thu=5→3, Fri=6→4, Sat=7→5, Sun=1→6
    const map: Record<number, number> = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 1: 6 };
    return map[dow] ?? 0;
  };
  const heatmapValues = Array.from({ length: 8 }, () => Array.from({ length: 7 }, () => 0));
  for (const h of heatmapAgg) {
    const row = h._id.hour; // 0-7
    const col = dowToCol(h._id.dow);
    if (row >= 0 && row < 8 && col >= 0 && col < 7) {
      heatmapValues[row][col] = h.count;
    }
  }

  const spark = (measure: (key: string) => number | null) =>
    slots.map(({ key, label }) => ({ date: label, value: measure(key) })).filter((p) => p.value !== null);
  const insights = (measure: (key: string) => number | null) =>
    slots.map(({ key, label }) => ({
      date: label,
      ...Object.fromEntries(PLATFORMS.map((p) => [p, measure(key + ":" + p)])),
    }));
  const late = (key: string) => { const c = buckets.get(key); return c ? c.eligible12 - c.within12 : 0; };
  const rate12 = (key: string) => { const c = buckets.get(key); return c ? responseRate(c.within12, c.eligible12) : null; };
  const rate10 = (key: string) => { const c = buckets.get(key); return c ? responseRate(c.within10, c.eligible10) : null; };
  const average = (key: string) => { const c = buckets.get(key); return c?.answered ? Math.round(c.seconds / c.answered) : null; };
  const countSeries = (counts: Map<string, number>) => ({
    value: [...counts.values()].reduce((sum, count) => sum + count, 0),
    spark: spark((key) => counts.get(key) ?? 0),
  });

  const total = conversationsPerDay.reduce((sum, count) => sum + count, 0);
  const answeredChats = responseStats.chatRows.reduce((count, row) => count + row.latest_inbound_answered, 0);
  const overview = {
    latest_chat_status: { answered: answeredChats, total: responseStats.chatRows.length, rate: responseRate(answeredChats, responseStats.chatRows.length) },
    new_vs_existing: customerCounts,
    conversations: { value: total, spark: spark((key) => convPerDayMap.get(key) ?? 0) },
    unanswered_12h: { value: responseStats.eligible12hTurns - responseStats.within12hTurns, spark: spark(late) },
    response_rate_12h: { value: responseRate(responseStats.within12hTurns, responseStats.eligible12hTurns), spark: spark(rate12) },
    response_rate_10min: { value: responseRate(responseStats.within10minTurns, responseStats.eligible10minTurns), spark: spark(rate10) },
    avg_response_time_seconds: {
      value: responseStats.answeredTurns ? Math.round(responseStats.avgResponseSeconds) : null, spark: spark(average),
    },
    messages_received: countSeries(messageBuckets.in),
    messages_sent: countSeries(messageBuckets.out),
  };

  const dateRangeLabel = statsRangeLabel(range, weekStart, weekEnd, slots.length);

  return json({
    has_real_data: total > 0 || overview.messages_received.value > 0,
    range,
    connected_shops: shops.length,
    date_range_label: dateRangeLabel,
    compare_label: statsCompareLabel(range),
    overview,
    insight: {
      customers_by_channel: insights((key) => customerChannels.get(key) ?? 0),
      unanswered_by_channel: insights(late),
      response_rate_12h_by_channel: insights(rate12),
      response_rate_10min_by_channel: insights(rate10),
      avg_response_time_by_channel: insights(average),
    },
    heatmap: {
      rows: ["0:00-3:00", "3:00-6:00", "6:00-9:00", "9:00-12:00", "12:00-15:00", "15:00-18:00", "18:00-21:00", "21:00-00:00"],
      cols: ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"],
      values: heatmapValues,
    },
  });
}
