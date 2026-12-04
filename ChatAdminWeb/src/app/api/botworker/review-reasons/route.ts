import { auditMutation } from "@/backend/service/adminRequestAudit";
import { NextRequest } from "next/server";
import { requirePageAccess } from "@/backend/middleware/authorize";
import { error, json, readJson } from "@/backend/lib/http";
import { logAdminEvent } from "@/backend/service/adminLogService";
import { systemConfigService } from "@/backend/service/systemConfigService";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const access = await requirePageAccess(req, "botworker");
  if (!access.ok) return access.response;
  const kind = req.nextUrl.searchParams.get("kind") ?? "edit";
  if (kind !== "edit" && kind !== "reject") return error("invalid review reason kind", 422);
  return json({ categories: await systemConfigService.getBotWorkerReviewReasonCategories(kind) });
}

async function handlePOST(req: NextRequest) {
  const access = await requirePageAccess(req, "botworker");
  if (!access.ok) return access.response;

  const kind = req.nextUrl.searchParams.get("kind") ?? "edit";
  if (kind !== "edit" && kind !== "reject") return error("invalid review reason kind", 422);

  const body = await readJson<{ category?: unknown }>(req);
  if (!body) return error("invalid body", 422);

  const result = await systemConfigService.addBotWorkerReviewReasonCategory(
    body.category,
    access.ctx.admin.admin_id,
    kind
  );
  if (!result.ok) return error(result.message, 422);

  if (result.added) {
    await logAdminEvent({
      action_type: "botworker.review_reason_category.add",
      actor: access.ctx.admin.admin_id,
      metadata: { category: result.category, kind },
      ip: access.ctx.ip,
    });
  }
  return json({ ok: true, category: result.category, categories: result.categories });
}

export const POST = auditMutation("/api/botworker/review-reasons", handlePOST);
