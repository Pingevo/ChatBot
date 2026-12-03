import { NextRequest } from "next/server";
import { requireAuth, canManageAvailability } from "@/backend/middleware/authorize";
import { error, json, readJson } from "@/backend/lib/http";
import { auth } from "@/backend/service/authService";
import { buildAvailabilityAuditEvent, logAdminEvent } from "@/backend/service/adminLogService";
import { adminAuditRequestId, auditMutation } from "@/backend/service/adminRequestAudit";
import { chatAcceptService } from "@/backend/service/chatAcceptService";
import { bangkokDate, bangkokNextMidnight, isLunchShift } from "@/backend/service/itimeScheduleService";
import { getSystemConfig } from "@/backend/service/systemConfigService";

interface AvailabilityBody {
  lunch_shift?: unknown;
  accepting?: unknown;
  ot_accepting?: unknown;
}

async function handlePATCH(req: NextRequest, context: { params: Promise<{ adminId: string }> }) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;
  const { adminId } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(adminId)) return error("invalid adminId", 400);
  const target = await auth.getAdminById(adminId);
  if (!target || target.is_deleted === true || !target.active) return error("admin not found", 404);
  if (!canManageAvailability(r.ctx.admin, target)) return error("forbidden", 403);

  const body = await readJson<AvailabilityBody>(req).catch(() => null);
  if (!body || !Object.keys(body).length || Object.keys(body).some((key) => !["lunch_shift", "accepting", "ot_accepting"].includes(key))) {
    return error("availability change is required", 400);
  }
  if ("lunch_shift" in body && !isLunchShift(body.lunch_shift)) return error("invalid lunch_shift", 400);
  if ("accepting" in body && typeof body.accepting !== "boolean") return error("accepting must be boolean", 400);
  if ("ot_accepting" in body && typeof body.ot_accepting !== "boolean") return error("ot_accepting must be boolean", 400);

  const now = new Date();
  const oldAvailability = await chatAcceptService.resolveEffectiveChatAvailability(target, now);
  const config = await getSystemConfig();
  const fields: Parameters<typeof auth.updateAdminAvailability>[1] = {};
  if (isLunchShift(body.lunch_shift)) fields.lunch_shift = body.lunch_shift;
  if (typeof body.accepting === "boolean") {
    fields.is_accepting_chats = body.accepting;
    fields.manual_chat_until = body.accepting || config.itime_schedule_enabled !== true ? null : bangkokNextMidnight(now);
  }
  if (typeof body.ot_accepting === "boolean") {
    fields.ot_accepting_date = body.ot_accepting ? bangkokDate(now) : null;
  }
  const updatedOk = await auth.updateAdminAvailability(adminId, fields);
  if (!updatedOk) return error("update failed", 500);
  const updated = await auth.getAdminById(adminId);
  if (!updated) return error("admin not found", 404);

  const availability = await chatAcceptService.resolveEffectiveChatAvailability(updated, now);
  const source = r.ctx.admin.admin_id === adminId ? "manual" : "dev";
  await chatAcceptService.transitionEffectiveSession(
    adminId,
    availability.accepting ? "accepting" : "paused",
    availability.reason,
    now,
    { source, actorId: r.ctx.admin.admin_id },
  );

  const oldValues = {
    accepting: oldAvailability.accepting,
    is_accepting_chats: target.is_accepting_chats !== false,
    lunch_shift: target.lunch_shift || null,
    ot_accepting_date: target.ot_accepting_date || null,
    manual_chat_until: target.manual_chat_until?.toISOString() || null,
  };
  const newValues = {
    accepting: availability.accepting,
    is_accepting_chats: updated.is_accepting_chats !== false,
    lunch_shift: updated.lunch_shift || null,
    ot_accepting_date: updated.ot_accepting_date || null,
    manual_chat_until: updated.manual_chat_until?.toISOString() || null,
    reason: availability.reason,
  };
  await logAdminEvent({
    ...buildAvailabilityAuditEvent({
      actorId: r.ctx.admin.admin_id,
      actorRole: r.ctx.admin.role,
      targetAdminId: adminId,
      oldValues,
      newValues,
      requestId: adminAuditRequestId.getStore(),
      source: source === "manual" ? "manual" : "dev",
    }),
    ip: r.ctx.ip,
  });
  return json({
    ok: true,
    admin_id: adminId,
    accepting: availability.accepting,
    reason: availability.reason,
    lunch_shift: updated.lunch_shift,
    ot_accepting: updated.ot_accepting_date === bangkokDate(now),
  });
}

export const PATCH = auditMutation("/api/team/admins/[adminId]/availability", handlePATCH);
