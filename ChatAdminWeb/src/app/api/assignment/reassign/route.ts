import { auditMutation } from "@/backend/service/adminRequestAudit";
// POST /api/assignment/reassign — ย้าย conversation ให้ agent คนอื่่น (manual)
// body: { conversation_id, new_admin_id, reason? }
// new_admin_id = null หมายถึงปล่อยงาน (unassign)
// ⚠️ ไม่สามารถ reassign ให้ superadmin หรือ dev ได้ — เฉพาะ role=admin เท่านั้น
import { NextRequest } from "next/server";
import { requirePageEdit } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { assignmentService } from "@/backend/service/assignmentService";
import { conversationService } from "@/backend/service/conversationService";
import { auth } from "@/backend/service/authService";
import { ObjectId } from "mongodb";

async function handlePOST(req: NextRequest) {
  const r = await requirePageEdit(req, "team");
  if (!r.ok) return r.response;

  const body = await readJson<{
    conversation_id?: string;
    new_admin_id?: string | null;
    reason?: string;
  }>(req);
  if (!body?.conversation_id) return error("conversation_id is required");

  // 🔒 ป้องกัน NoSQL injection — coerce ค่าจาก body เป็น string เสมอ
  const conversationId = String(body.conversation_id);
  const newAdminId = body.new_admin_id != null ? String(body.new_admin_id) : null;
  const reason = body.reason != null ? String(body.reason) : undefined;

  const conv = await conversationService.getConversation(conversationId);
  if (!conv) return error("conversation not found", 404);

  // ℹ️ Shared inbox — editor ทุกคน reassign ได้

  // ตรวจสอบว่า target admin เป็น role=admin เท่านั้น
  if (newAdminId) {
    const targetAdmin = await auth.getAdminById(newAdminId);
    if (!targetAdmin) return error("target admin not found", 404);
    if (targetAdmin.role !== "admin") {
      return error("ไม่สามารถมอบหมายงานให้ superadmin หรือ dev ได้ — เฉพาะ admin เท่านั้น", 403);
    }
    // ⚡ transfer eligibility — ห้ามโยนให้ admin ที่ inactive หรือพักรับแชท
    if (targetAdmin.active === false) {
      return error("ไม่สามารถมอบหมายงานให้ admin ที่ inactive ได้", 422);
    }
    if (!(await assignmentService.isManualTransferEligible(newAdminId))) {
      return error("ไม่สามารถมอบหมายงานให้ admin ที่พักรับแชทหรืออยู่นอกช่วงรับงานได้", 422);
    }
  }

  const actor = r.ctx.admin.username || r.ctx.admin.email || "admin";
  await assignmentService.reassignConversation(
    {
      _id: conv._id as unknown as ObjectId,
      conversation_id: conv.conversation_id,
      shop_id: conv.shop_id,
    },
    newAdminId,
    actor,
    reason
  );

  return json({ ok: true });
}

export const POST = auditMutation("/api/assignment/reassign", handlePOST);
