// ChatAccept service — track สถานะรับแชท/พัก ของ admin + เวลาทำงาน
//
// Data flow:
//   admin toggle รับแชท (true)  → startSession(accepting)
//   admin toggle พัก (false)     → startSession(paused) (close ก่อนหน้าถ้ามี)
//
// Session ปัจจุบัน = the latest open session for each admin
//   - state "accepting" → กำลังรับแชทอยู่
//   - state "paused"    → กำลังพักอยู่
//
// Stats วันนี้ = sum ของ duration แยกตาม state ตั้งแต่เทียงถึงปัจจุบัน
import { Document } from "mongodb";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import {
  bangkokDate,
  findItimeUser,
  getItimeSchedule,
  scheduleAvailabilityForAdmin,
} from "./itimeScheduleService";
import type { AdminScheduleAvailabilityProfile, ScheduleAvailability } from "./itimeScheduleService";

export type AcceptState = "accepting" | "paused";

export interface ChatAcceptSessionDoc extends Document {
  session_id: string;
  admin_id: string;
  state: AcceptState;
  started_at: Date;
  ended_at?: Date;
  duration_ms?: number;         // กรอกตอน close session
  reason?: string;              // optional note
  source?: "manual" | "dev" | "schedule";
  actor_id?: string;
}

export interface ChatAcceptStats {
  accepting_ms: number;
  paused_ms: number;
  accepting_sessions: number;
  paused_sessions: number;
}

export type TeamStatusPeriod = "day" | "month" | "year" | "range";
export interface SessionTransitionActor { source: "manual" | "dev" | "schedule"; actorId?: string }
export interface SessionTransitionPlan {
  changed: boolean;
  close?: { ended_at: Date; duration_ms: number };
  next?: { state: AcceptState; started_at: Date; reason: string; source: SessionTransitionActor["source"]; actor_id?: string };
}

export function resolveEffectiveSessionTransition(
  current: Pick<ChatAcceptSessionDoc, "admin_id" | "state" | "started_at"> | null,
  state: AcceptState,
  reason: string,
  effectiveAt: Date,
  actor: SessionTransitionActor = { source: "schedule" },
): SessionTransitionPlan {
  if (current?.state === state) return { changed: false };
  const startedAt = current && effectiveAt < current.started_at ? current.started_at : effectiveAt;
  const close = current ? {
    ended_at: startedAt,
    duration_ms: Math.max(0, startedAt.getTime() - current.started_at.getTime()),
  } : undefined;
  return {
    changed: true,
    ...(close ? { close } : {}),
    next: {
      state,
      started_at: startedAt,
      reason,
      source: actor.source,
      ...(actor.actorId ? { actor_id: actor.actorId } : {}),
    },
  };
}

export function aggregateSessionPeriodStats(
  adminIds: string[],
  sessions: Pick<ChatAcceptSessionDoc, "admin_id" | "state" | "started_at" | "ended_at">[],
  start: Date,
  end: Date,
  asOf: Date,
): Record<string, ChatAcceptStats> {
  const result: Record<string, ChatAcceptStats> = {};
  for (const adminId of adminIds) {
    result[adminId] = { accepting_ms: 0, paused_ms: 0, accepting_sessions: 0, paused_sessions: 0 };
  }
  const startMs = start.getTime();
  const endMs = Math.min(end.getTime(), asOf.getTime());
  if (endMs <= startMs) return result;
  for (const session of sessions) {
    const stat = result[session.admin_id];
    if (!stat) continue;
    const clippedStart = Math.max(session.started_at.getTime(), startMs);
    const clippedEnd = Math.min((session.ended_at ?? asOf).getTime(), endMs, asOf.getTime());
    const durationMs = Math.max(0, clippedEnd - clippedStart);
    if (!durationMs) continue;
    if (session.state === "accepting") {
      stat.accepting_ms += durationMs;
      stat.accepting_sessions += 1;
    } else {
      stat.paused_ms += durationMs;
      stat.paused_sessions += 1;
    }
  }
  return result;
}

function _bangkokMidnight(date: string): Date {
  const value = new Date(`${date}T00:00:00+07:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(value.getTime()) || bangkokDate(value) !== date) {
    throw new RangeError("date must be a valid Bangkok calendar date");
  }
  return value;
}

export function getBangkokPeriodBounds(
  period: TeamStatusPeriod,
  input: { date?: string; from?: string; to?: string },
  now: Date = new Date(),
): { start: Date; end: Date } {
  if (period === "day") {
    const start = _bangkokMidnight(input.date || bangkokDate(now));
    return { start, end: new Date(start.getTime() + 86400000) };
  }
  if (period === "month") {
    const month = input.date || bangkokDate(now);
    const match = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(month);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) throw new RangeError("date must be YYYY-MM or YYYY-MM-DD");
    if (month.length === 10) _bangkokMidnight(month);
    const year = Number(match[1]);
    const monthNumber = Number(match[2]);
    const start = _bangkokMidnight(`${match[1]}-${match[2]}-01`);
    const next = new Date(Date.UTC(year, monthNumber, 1));
    const endKey = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
    return { start, end: _bangkokMidnight(endKey) };
  }
  if (period === "year") {
    const yearValue = input.date || bangkokDate(now);
    const match = /^(\d{4})(?:-\d{2}-\d{2})?$/.exec(yearValue);
    if (!match) throw new RangeError("date must be YYYY or YYYY-MM-DD");
    if (yearValue.length === 10) _bangkokMidnight(yearValue);
    const start = _bangkokMidnight(`${match[1]}-01-01`);
    return { start, end: _bangkokMidnight(`${Number(match[1]) + 1}-01-01`) };
  }
  if (!input.from || !input.to) throw new RangeError("range period requires from and to dates");
  const start = _bangkokMidnight(input.from);
  const lastDay = _bangkokMidnight(input.to);
  if (lastDay < start) throw new RangeError("to must be on or after from");
  return { start, end: new Date(lastDay.getTime() + 86400000) };
}

function genSessionId(): string {
  return "cas_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * ปิด session เปิดที่ยังไม่จบ ของ admin (ถ้ามี) — คำนวณ duration
 */
async function closeOpenSession(adminId: string): Promise<void> {
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  const open = await coll.findOne({
    admin_id: adminId,
    ended_at: { $exists: false },
  });
  if (!open) return;
  const now = new Date();
  await coll.updateOne(
    { _id: open._id },
    { $set: { ended_at: now, duration_ms: now.getTime() - open.started_at.getTime() } }
  );
}

export async function transitionEffectiveSession(
  adminId: string,
  state: AcceptState,
  reason: string,
  effectiveAt: Date,
  actor: SessionTransitionActor = { source: "schedule" },
): Promise<ChatAcceptSessionDoc | null> {
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  const current = await coll.findOne({
    admin_id: adminId,
    ended_at: { $exists: false },
  }, { sort: { started_at: -1 } });
  const transition = resolveEffectiveSessionTransition(current, state, reason, effectiveAt, actor);
  if (!transition.changed || !transition.next) return current;
  if (current && transition.close) {
    await coll.updateOne(
      { _id: current._id, ended_at: { $exists: false } },
      { $set: transition.close },
    );
  }
  const next: ChatAcceptSessionDoc = {
    session_id: genSessionId(),
    admin_id: adminId,
    ...transition.next,
  };
  await coll.insertOne(next);
  return next;
}

/**
 * Start a new session — ปิด session เดิมก่อน (ถ้ามี) แล้วเปิดใหม่
 * เรียกเมื่อ admin toggle รับแชท/พัก
 */
export async function startSession(
  adminId: string,
  state: AcceptState,
  reason?: string
): Promise<ChatAcceptSessionDoc> {
  await closeOpenSession(adminId);
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  const doc: ChatAcceptSessionDoc = {
    session_id: genSessionId(),
    admin_id: adminId,
    state,
    started_at: new Date(),
    reason,
  };
  await coll.insertOne(doc);
  return doc;
}

/**
 * สถานะปัจจุบันของ admin — session ล่าสุดที่ยังเปิดอยู่ (ถ้ามี)
 */
export async function getCurrentState(
  adminId: string
): Promise<{ state: AcceptState; since: Date } | null> {
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  const open = await coll.findOne({
    admin_id: adminId,
    ended_at: { $exists: false },
  }, { sort: { started_at: -1 } });
  if (!open) return null;
  return { state: open.state, since: open.started_at };
}

/**
 * สถานะปัจจุบันของหลาย admin พร้อมกัน — ใช้ใน Team page
 */
export async function getCurrentStates(
  adminIds: string[]
): Promise<Record<string, { state: AcceptState; since: Date } | null>> {
  if (adminIds.length === 0) return {};
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  // หา session เปิดทั้งหมดของ admin เหล่านี้
  const openSessions = await coll
    .find({
      admin_id: { $in: adminIds },
      ended_at: { $exists: false },
    })
    .sort({ started_at: -1 })
    .toArray();
  // เอา session ล่าสุดของแต่ละ admin
  const result: Record<string, { state: AcceptState; since: Date } | null> = {};
  for (const id of adminIds) result[id] = null;
  for (const s of openSessions) {
    if (result[s.admin_id] === null) {
      result[s.admin_id] = { state: s.state, since: s.started_at };
    }
  }
  return result;
}

/**
 * Stats ของ admin วันนี้ (เที่ยงคืนถึงปัจจุบัน)
 * คืน: { accepting_ms, paused_ms, accepting_sessions, paused_sessions }
 */
export async function getTodayStats(
  adminId: string,
  now: Date = new Date()
): Promise<ChatAcceptStats> {
  const stats = await getTodayStatsBatch([adminId], now);
  return stats[adminId] || { accepting_ms: 0, paused_ms: 0, accepting_sessions: 0, paused_sessions: 0 };
}

/**
 * Stats ของหลาย admin วันนี้ — ใช้ใน Team page
 */
export async function getTodayStatsBatch(
  adminIds: string[],
  now: Date = new Date()
): Promise<Record<string, ChatAcceptStats>> {
  const bounds = getBangkokPeriodBounds("day", { date: bangkokDate(now) }, now);
  return getPeriodStatsBatch(adminIds, bounds.start, bounds.end, now);
}

export async function getPeriodStatsBatch(
  adminIds: string[],
  start: Date,
  end: Date,
  asOf: Date = new Date(),
): Promise<Record<string, ChatAcceptStats>> {
  if (!adminIds.length) return {};
  const effectiveEnd = new Date(Math.min(end.getTime(), asOf.getTime()));
  if (effectiveEnd <= start) return aggregateSessionPeriodStats(adminIds, [], start, end, asOf);
  const coll = await getCollection<ChatAcceptSessionDoc>(COLLECTIONS.chatAcceptSessions);
  const sessions = await coll.find({
    admin_id: { $in: adminIds },
    started_at: { $lt: effectiveEnd },
    $or: [
      { ended_at: { $gt: start } },
      { ended_at: { $exists: false } },
    ],
  }).sort({ started_at: 1 }).toArray();
  return aggregateSessionPeriodStats(adminIds, sessions, start, end, asOf);
}

export async function resolveEffectiveChatAvailability(
  admin: AdminScheduleAvailabilityProfile,
  now: Date = new Date(),
): Promise<ScheduleAvailability> {
  const { getSystemConfig } = await import("./systemConfigService");
  const config = await getSystemConfig();
  const unix = Math.floor(now.getTime() / 1000);
  if (config.itime_schedule_enabled !== true) {
    return { accepting: admin.is_accepting_chats !== false, reason: admin.is_accepting_chats === false ? "manual_pause" : "working" };
  }
  const schedule = await getItimeSchedule(
    bangkokDate(new Date(now.getTime() - 86400000)),
    bangkokDate(new Date(now.getTime() + 86400000)),
  );
  if (!schedule || schedule.stale) return scheduleAvailabilityForAdmin(admin, undefined, unix, config);
  const user = findItimeUser(schedule.data.users, admin.email);
  return scheduleAvailabilityForAdmin(admin, user, unix, config);
}

export async function reconcileScheduledSessions(now: Date = new Date()): Promise<void> {
  const [{ auth }, { getSystemConfig }] = await Promise.all([
    import("./authService"),
    import("./systemConfigService"),
  ]);
  const config = await getSystemConfig();
  if (config.itime_schedule_enabled !== true) return;

  const today = bangkokDate(now);
  const yesterday = bangkokDate(new Date(now.getTime() - 86400000));
  const tomorrow = bangkokDate(new Date(now.getTime() + 86400000));
  const [admins, schedule] = await Promise.all([
    auth.listAdmins(),
    getItimeSchedule(yesterday, tomorrow),
  ]);
  if (!schedule || schedule.stale) return;

  const users = schedule.data.users;
  const unixNow = Math.floor(now.getTime() / 1000);
  const effectiveAdmins = admins.filter((admin) => admin.active);
  const openStates = await getCurrentStates(effectiveAdmins.map((admin) => admin.admin_id));

  for (const admin of effectiveAdmins) {
    const user = findItimeUser(users, admin.email);
    if (!user || !["Customer Service", "Technical Service", "Sale Support"].includes(user.department || "")) continue;

    const manualUntil = admin.manual_chat_until ? new Date(admin.manual_chat_until) : undefined;
    const profile = {
      ...admin,
      manual_chat_until: manualUntil,
      ot_accepting_date: (admin as typeof admin & { ot_accepting_date?: string }).ot_accepting_date,
    };
    const current = openStates[admin.admin_id];
    let cursor = current ? Math.floor(current.since.getTime() / 1000) : unixNow;
    let state = current?.state || null;
    let steps = 0;

    while (cursor <= unixNow && steps++ < 200) {
      const decision = scheduleAvailabilityForAdmin(profile, user, cursor, config);
      if (decision.reason === "unknown") break;
      const nextState: AcceptState = decision.accepting ? "accepting" : "paused";
      if (state === null || state !== nextState) {
        await transitionEffectiveSession(
          admin.admin_id,
          nextState,
          decision.reason,
          new Date(cursor * 1000),
          { source: "schedule" },
        );
        state = nextState;
      }
      const next = decision.transitionAt;
      if (next === undefined || next <= cursor || next > unixNow) break;
      cursor = next;
    }

    // If the open interval predates the fetched schedule window, apply the known current state now.
    const currentDecision = scheduleAvailabilityForAdmin(profile, user, unixNow, config);
    const currentDecisionState = currentDecision.accepting ? "accepting" : "paused";
    if (currentDecision.reason !== "unknown" && state !== currentDecisionState) {
      await transitionEffectiveSession(
        admin.admin_id,
        currentDecisionState,
        currentDecision.reason,
        now,
        { source: "schedule" },
      );
    }
  }
}

const RECONCILE_INTERVAL_MS = 5 * 60 * 1000;
const reconcilerGlobal = globalThis as typeof globalThis & { __itimeAcceptReconciler?: ReturnType<typeof setInterval> };

export function startScheduledSessionReconciler(): void {
  if (reconcilerGlobal.__itimeAcceptReconciler) return;
  const run = () => {
    void reconcileScheduledSessions().catch((error) => {
      console.error("[chat-accept] schedule reconciliation failed", error instanceof Error ? error.message : "unknown");
    });
  };
  run();
  reconcilerGlobal.__itimeAcceptReconciler = setInterval(run, RECONCILE_INTERVAL_MS);
  reconcilerGlobal.__itimeAcceptReconciler.unref?.();
}

export const chatAcceptService = {
  startSession,
  closeOpenSession,
  getCurrentState,
  getCurrentStates,
  getTodayStats,
  getTodayStatsBatch,
  transitionEffectiveSession,
  getPeriodStatsBatch,
  resolveEffectiveChatAvailability,
  aggregateSessionPeriodStats,
  getBangkokPeriodBounds,
  resolveEffectiveSessionTransition,
  reconcileScheduledSessions,
  startScheduledSessionReconciler,
};
