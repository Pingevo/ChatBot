import { auditMutation } from "@/backend/service/adminRequestAudit";
// POST /api/admin/conversations/:id/handoff — hand off conversation to admin pool
// ใช้ handoffService — จะ assign ให้ admin คนถัดไป (round-robin)
// ถ้า conversation ปิดอยู่ → reopen อัตโนมัติ + assign ใหม่
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { handoffService, handoffOutcomeHttpStatus } from "@/backend/service/handoffService";
import { conversationService } from "@/backend/service/conversationService";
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
  const conv = await conversationService.getConversation(conversationId);
  if (!conv) return error("conversation not found", 404);

  // ℹ️ Shared inbox — admin ทุกคน handoff ได้
  const outcome = await handoffService.handoffToAdmin({
    conversationId,
    platform: conv.platform,
    shopId: conv.shop_id,
    reason: "manual handoff from admin UI",
  });

  invalidateConversationsCache();
  invalidateBotworkerCache();
  // ⚡ failed/emit_incomplete ห้าม 2xx (route contract เดียวกับ bot-handoff)
  const httpStatus = handoffOutcomeHttpStatus(outcome);
  return json({
    ok: httpStatus < 300,
    outcome,
    assigned_to: outcome.assigned_to,
    assigned_to_name: outcome.assigned_to_name,
    reopened: outcome.reopened,
    assignment_reason: outcome.reason,
  }, httpStatus);
}

export const POST = auditMutation("/api/admin/conversations/[conversationId]/handoff", handlePOST);
