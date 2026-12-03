// GET /api/team/chat-status — login presence, effective chat state, and period durations for admins
//
// สิทธิ์: superadmin / dev / admin (admin ดูได้ แต่แก้ไม่ได้)
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json } from "@/backend/lib/http";
import { auth } from "@/backend/service/authService";
import { chatAcceptService } from "@/backend/service/chatAcceptService";
import type { TeamStatusPeriod } from "@/backend/service/chatAcceptService";
import { acceptanceStateFromSchedule, bangkokDate, findItimeUser, getItimeSchedule, scheduleAvailabilityForAdmin } from "@/backend/service/itimeScheduleService";
import { getSystemConfig } from "@/backend/service/systemConfigService";

interface AdminBasic {
  admin_id: string;
  name: string;
  username: string;
  role: string;
  active: boolean;
  is_accepting_chats?: boolean;
}

export async function GET(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;

  // ดึง admins list (เฉพาะ active)
  const admins = await auth.listAdmins();
  const activeAdmins = admins.filter((a) => a.active);
  const adminIds = activeAdmins.map((a) => a.admin_id);

  const params = req.nextUrl.searchParams;
  const requestedPeriod = params.get("period") || "day";
  if (!["day", "month", "year", "range"].includes(requestedPeriod)) {
    return json({ error: "period must be day, month, year, or range" }, 400);
  }
  const period = requestedPeriod as TeamStatusPeriod;
  const now = new Date();
  let bounds: { start: Date; end: Date };
  try {
    bounds = chatAcceptService.getBangkokPeriodBounds(period, {
      date: params.get("date") || undefined,
      from: params.get("from") || undefined,
      to: params.get("to") || undefined,
    }, now);
  } catch (cause) {
    return json({ error: cause instanceof Error ? cause.message : "invalid period bounds" }, 400);
  }
  const config = await getSystemConfig();
  const itimeOn = config.itime_schedule_enabled === true;
  const [currentStates, periodStats, schedule, onlineAdminIds] = await Promise.all([
    chatAcceptService.getCurrentStates(adminIds),
    chatAcceptService.getPeriodStatsBatch(adminIds, bounds.start, bounds.end, now),
    itimeOn ? getItimeSchedule(bangkokDate(new Date(now.getTime() - 86400000)), bangkokDate(new Date(now.getTime() + 86400000))) : Promise.resolve(null),
    auth.getOnlineAdminIds(adminIds, now),
  ]);
  const itimeUsers = schedule?.data.users || [];

  const rows = activeAdmins.map((a) => {
    const current = currentStates[a.admin_id] || null;
    const stats = periodStats[a.admin_id] || {
      accepting_ms: 0,
      paused_ms: 0,
      accepting_sessions: 0,
      paused_sessions: 0,
    };
    const itimeUser = findItimeUser(itimeUsers, a.email);
    const scheduleAvailability = itimeOn && schedule && !schedule.stale
      ? scheduleAvailabilityForAdmin(a, itimeUser, Math.floor(now.getTime() / 1000), config)
      : null;
    return {
      admin_id: a.admin_id,
      name: a.name,
      username: a.username,
      role: a.role,
      is_online: onlineAdminIds.has(a.admin_id),
      lunch_shift: a.lunch_shift,
      manual_paused: a.is_accepting_chats === false,
      ot_accepting: a.ot_accepting_date === bangkokDate(now),
      // สถานะปัจจุบัน — ถ้าไม่มี session เปิดอยู่ ให้ดูจาก is_accepting_chats ของ profile
      current_state: !itimeOn
        ? current?.state || (a.is_accepting_chats === false ? "paused" : "accepting")
        : scheduleAvailability ? acceptanceStateFromSchedule(scheduleAvailability) : "unknown",
      current_since: current?.since || null,
      // Stats are clipped to the requested Bangkok period and as_of timestamp.
      accepting_ms: stats.accepting_ms,
      paused_ms: stats.paused_ms,
      accepting_sessions: stats.accepting_sessions,
      paused_sessions: stats.paused_sessions,
    };
  });

  return json({
    rows,
    period,
    period_start: bounds.start.toISOString(),
    period_end: bounds.end.toISOString(),
    as_of: now.toISOString(),
  });
}
