import { auditMutation } from "@/backend/service/adminRequestAudit";
// POST /api/workflows/[workflowId]/toggle — enable/disable workflow
// body: { enabled: boolean }
import { NextRequest } from "next/server";
import { requirePageEdit } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { workflowService } from "@/backend/service/workflowService";

async function handlePOST(
  req: NextRequest,
  { params }: { params: Promise<{ workflowId: string }> }
) {
  const r = await requirePageEdit(req, "workflow");
  if (!r.ok) return r.response;
  const { workflowId } = await params;

  const body = await readJson<{ enabled?: boolean }>(req);
  if (!body || typeof body.enabled !== "boolean") {
    return error("enabled (boolean) is required", 422);
  }

  try {
    const ok = await workflowService.toggleWorkflow(workflowId, body.enabled, r.ctx.admin.admin_id);
    if (!ok) return error("workflow not found", 404);
    return json({ ok: true, enabled: body.enabled });
  } catch (err) {
    // activation invariant (imported drafts) → 422 เหมือน PATCH validation convention
    return error((err as Error).message, 422);
  }
}

export const POST = auditMutation("/api/workflows/[workflowId]/toggle", handlePOST);
