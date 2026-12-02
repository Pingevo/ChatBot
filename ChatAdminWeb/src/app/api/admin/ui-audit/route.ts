import type { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { error, json, readJson } from "@/backend/lib/http";
import { logAdminEvent } from "@/backend/service/adminLogService";

const PAGES = new Set([
  "admin-config", "backlog", "botworker", "config", "generations", "knowledge", "live-assignment",
  "llm", "persona", "quick-replies", "roles", "settings", "shop-settings", "shops", "team",
  "tickets", "triggers", "users", "workflows",
]);

const CONTROLS = new Set(["cancel_form", "preview_backlog", "commit_backlog", "select_quick_reply"]);

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const data = await readJson<{ page?: string; control?: string }>(req);
  if (!data?.page || !PAGES.has(data.page)) return error("invalid management page", 422);

  if (data.control !== undefined && !CONTROLS.has(data.control)) return error("invalid management control", 422);

  await logAdminEvent({
    action_type: data.control ? "admin.ui_action" : "admin.ui_page_view",
    actor: auth.ctx.admin.admin_id,
    metadata: { page: data.page, control: data.control, reported_by: "browser" },
  });
  return json({ ok: true });
}
