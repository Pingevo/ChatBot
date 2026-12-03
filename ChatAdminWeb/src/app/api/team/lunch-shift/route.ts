import { auditMutation, adminAuditRequestId } from "@/backend/service/adminRequestAudit";
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { auth } from "@/backend/service/authService";
import { buildAvailabilityAuditEvent, logAdminEvent } from "@/backend/service/adminLogService";
import { chatAcceptService } from "@/backend/service/chatAcceptService";
import { isLunchShift } from "@/backend/service/itimeScheduleService";
import { json, error, readJson } from "@/backend/lib/http";

async function handlePATCH(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;
  const body = await readJson<{ lunch_shift?: string }>(req).catch(() => null);
  if (!body || !isLunchShift(body.lunch_shift)) return error("invalid lunch_shift", 400);
  const admin = await auth.getAdminById(r.ctx.admin.admin_id);
  if (!admin) return error("admin not found", 404);
  const now = new Date();
  const oldAvailability = await chatAcceptService.resolveEffectiveChatAvailability(admin, now);
  const ok = await auth.updateAdminAvailability(r.ctx.admin.admin_id, { lunch_shift: body.lunch_shift });
  if (!ok) return error("update failed", 500);
  const updated = await auth.getAdminById(r.ctx.admin.admin_id);
  if (!updated) return error("admin not found", 404);
  const availability = await chatAcceptService.resolveEffectiveChatAvailability(updated, now);
  await chatAcceptService.transitionEffectiveSession(
    admin.admin_id,
    availability.accepting ? "accepting" : "paused",
    availability.reason,
    now,
    { source: "manual", actorId: admin.admin_id },
  );
  await logAdminEvent({
    ...buildAvailabilityAuditEvent({
      actorId: admin.admin_id,
      actorRole: admin.role,
      targetAdminId: admin.admin_id,
      oldValues: { lunch_shift: admin.lunch_shift || null, accepting: oldAvailability.accepting },
      newValues: { lunch_shift: body.lunch_shift, accepting: availability.accepting, reason: availability.reason },
      requestId: adminAuditRequestId.getStore(),
      source: "manual",
    }),
    ip: r.ctx.ip,
  });
  return json({ ok: true, lunch_shift: body.lunch_shift });
}

export const PATCH = auditMutation("/api/team/lunch-shift", handlePATCH);
