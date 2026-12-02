import { auditMutation } from "@/backend/service/adminRequestAudit";
// POST /api/workflows/[workflowId]/restore — กู้คืน workflow ที่ถูก soft delete
import { NextRequest } from "next/server";
import { requirePageEdit } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { workflowService } from "@/backend/service/workflowService";

async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ workflowId: string }> }
) {
  const r = await requirePageEdit(req, "workflow");
  if (!r.ok) return r.response;
  const { workflowId } = await params;

  const ok = await workflowService.restoreWorkflow(workflowId, r.ctx.admin.admin_id);
  if (!ok) return error("workflow not found or not deleted", 404);
  return json({ ok: true });
}

export const POST = auditMutation("/api/workflows/[workflowId]/restore", handlePOST);
