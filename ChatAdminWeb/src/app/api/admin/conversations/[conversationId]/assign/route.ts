import { auditMutation } from "@/backend/service/adminRequestAudit";
// POST /api/admin/conversations/:id/assign — assign conversation to admin
// body: { admin_id: string }
// ⚡ C1 — เขียน statusConversation เท่านั้น (ไม่เขียน conversations ที่โดน dump ทับ)
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { conversationService } from "@/backend/service/conversationService";
import { handoffService, handoffOutcomeHttpStatus } from "@/backend/service/handoffService";
import { invalidateConversationsCache } from "@/app/api/admin/conversations/route";
// ⚡ G-fix — invalidate botworker cache ด้วย (dynamic import กัน circular dep)
async function invalidateBotworkerCache() {
  try {
    const mod = await import("@/backend/service/botworkerConversationCache");
    if (typeof (mod as unknown as { invalidateBotworkerCache?: () => void }).invalidateBotworkerCache === "function") {
      (mod as unknown as { invalidateBotworkerCache: () => void }).invalidateBotworkerCache();
    }
  } catch { /* ignore */ }
}

async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;

  const { conversationId } = await params;
  const body = await readJson<{ admin_id?: string }>(req);
  if (!body || !body.admin_id) return error("admin_id is required", 422);

  // 🔒 coerce (NoSQL injection prevention)
  const targetAdminId = String(body.admin_id);
  const conv = await conversationService.getConversation(conversationId);
  if (!conv) return error("conversation not found", 404);

  // ⚡ Phase 2B.2 — direct assign ผ่าน persisted-outcome owner เดียว (commitHandoffState)
  //   ไม่เขียน conversations เพราะโดน sellcenter dump ทับทุก 2 วิ
  const outcome = await handoffService.handoffToAdmin({
    conversationId,
    shopId: conv.shop_id,
    platform: conv.platform,
    reason: `manual assign by ${r.ctx.admin.admin_id}`,
    targetAdminId,
    actor: r.ctx.admin.admin_id,
  });

  // ⚡ emit_incomplete → 503 retryable (ownership kept — caller ลองใหม่ได้);
  //   failed อื่น → non-2xx ตาม error_code (route contract เดียวกับ bot-handoff)
  if (outcome.emit_incomplete || outcome.state === "failed") {
    return error(
      outcome.state === "failed" ? "assign failed" : "assign emitted but side-effects incomplete — retry",
      handoffOutcomeHttpStatus(outcome)
    );
  }
  if (outcome.assigned_to !== targetAdminId) {
    // owner เปลี่ยนระหว่างรอ — รายงาน persisted winner (ไม่ใช่ stale guess)
    return json({
      ok: false,
      conflict: true,
      assigned_to: outcome.assigned_to,
      message: "conversation was modified by another admin — please refresh",
    }, 409);
  }

  invalidateConversationsCache();
  invalidateBotworkerCache();
  return json({ ok: true, assigned_to: targetAdminId });
}

export const POST = auditMutation("/api/admin/conversations/[conversationId]/assign", handlePOST);
