import { auditMutation } from "@/backend/service/adminRequestAudit";
// PATCH /api/profile/accepting-chats — toggle สถานะรับแชทของตัวเอง
// body: { is_accepting_chats: boolean }
//
// เมื่อ false → ระบบจะไม่จ่ายแชทใหม่ให้ (แต่แชทเดิมที่ assign อยู่ยังเป็นของตัวเอง)
// ใช้ตอนลาหยุด ลาพัก หรืออยากพักตอบแชท
//
// Phase 8 — เพิ่ม session tracking + log เป็น action เฉพาะ (chat_accept.start/stop)
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { auth } from "@/backend/service/authService";
import { buildAvailabilityAuditEvent, logAdminEvent } from "@/backend/service/adminLogService";
import { adminAuditRequestId } from "@/backend/service/adminRequestAudit";
import { chatAcceptService } from "@/backend/service/chatAcceptService";
import { bangkokNextMidnight } from "@/backend/service/itimeScheduleService";
import { getSystemConfig } from "@/backend/service/systemConfigService";

async function handlePATCH(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;

  const body = await readJson<{ is_accepting_chats?: boolean }>(req).catch(() => null);
  if (!body || typeof body.is_accepting_chats !== "boolean") {
    return error("is_accepting_chats (boolean) is required", 400);
  }

  const now = new Date();
  const before = await auth.getAdminById(r.ctx.admin.admin_id);
  if (!before) return error("admin not found", 404);
  const oldAvailability = await chatAcceptService.resolveEffectiveChatAvailability(before, now);
  let manualUntil: Date | undefined;
  if ((await getSystemConfig()).itime_schedule_enabled === true) {
    manualUntil = bangkokNextMidnight(now);
  }
  const ok = await auth.updateAdminAvailability(r.ctx.admin.admin_id, {
    is_accepting_chats: body.is_accepting_chats,
    manual_chat_until: body.is_accepting_chats ? null : manualUntil || null,
  });
  if (!ok) return error("update failed", 500);

  const after = await auth.getAdminById(r.ctx.admin.admin_id);
  if (!after) return error("admin not found", 404);
  const availability = await chatAcceptService.resolveEffectiveChatAvailability(after, now);
  const state = availability.accepting ? "accepting" : "paused";
  await chatAcceptService.transitionEffectiveSession(r.ctx.admin.admin_id, state, availability.reason, now, {
    source: "manual", actorId: r.ctx.admin.admin_id,
  });

  await logAdminEvent({
    ...buildAvailabilityAuditEvent({
      actorId: r.ctx.admin.admin_id,
      actorRole: r.ctx.admin.role,
      targetAdminId: r.ctx.admin.admin_id,
      oldValues: {
        accepting: oldAvailability.accepting,
        is_accepting_chats: before.is_accepting_chats !== false,
        manual_chat_until: before.manual_chat_until?.toISOString() || null,
      },
      newValues: {
        accepting: availability.accepting,
        is_accepting_chats: body.is_accepting_chats,
        manual_chat_until: manualUntil?.toISOString() || null,
        reason: availability.reason,
      },
      requestId: adminAuditRequestId.getStore(),
      actionType: body.is_accepting_chats ? "chat_accept.start" : "chat_accept.stop",
      source: "manual",
    }),
    ip: r.ctx.ip,
  });

  return json({ ok: true, is_accepting_chats: body.is_accepting_chats });
}

export const PATCH = auditMutation("/api/profile/accepting-chats", handlePATCH);
