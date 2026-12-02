import { auditMutation } from "@/backend/service/adminRequestAudit";
// PATCH /api/kb/[id]/toggle — enable/disable a KB entry
import { NextRequest } from "next/server";
import { requirePageEdit } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { knowledgeBaseService } from "@/backend/service/knowledgeBaseService";

async function handlePATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const r = await requirePageEdit(req, "kb");
  if (!r.ok) return r.response;
  const { id } = await params;
  let body: any;
  try {
    body = await req.json();
  } catch {
    return error("invalid body", 400);
  }
  if (typeof body?.active !== "boolean") return error("active (boolean) is required", 400);
  const ok = await knowledgeBaseService.toggleKbActive(id, body.active, r.ctx.admin.admin_id);
  if (!ok) return error("not found", 404);
  return json({ ok: true });
}

export const PATCH = auditMutation("/api/kb/[id]/toggle", handlePATCH);
