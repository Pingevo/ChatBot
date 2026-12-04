import { type NextRequest } from "next/server";
import { requireSuperadmin } from "@/backend/middleware/authorize";
import { logAdminEvent } from "@/backend/service/adminLogService";
import { connectKnowledge } from "@/backend/service/supabaseKnowledge";
import { handleKnowledgeRequest, knowledgeFailure } from "@/backend/service/supabaseKnowledgeHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: NextRequest) {
  const auth = await requireSuperadmin(request);
  if (!auth.ok) return auth.response;
  let auditFailed = false;
  try {
    const response = await handleKnowledgeRequest(request, connectKnowledge(), async (metadata) => {
      try {
        await logAdminEvent({
          action_type: metadata.action === "export" ? "admin.supabase_knowledge.export" : "admin.supabase_knowledge.mutate",
          actor: auth.ctx.admin.admin_id,
          metadata, ip: auth.ctx.ip,
        });
      } catch {
        auditFailed = true;
        console.error("[supabase-knowledge] operation completed but audit log failed", {
          actor: auth.ctx.admin.admin_id, ...metadata,
        });
      }
    });
    if (auditFailed) response.headers.set("x-knowledge-audit-warning", "1");
    return response;
  } catch (error) {
    return knowledgeFailure(error);
  }
}

export { handle as GET, handle as POST };
