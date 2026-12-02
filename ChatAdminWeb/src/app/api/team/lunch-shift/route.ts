import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { auth } from "@/backend/service/authService";
import { json, error, readJson } from "@/backend/lib/http";

export async function PATCH(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;
  const body = await readJson<{ lunch_shift?: string }>(req).catch(() => null);
  if (body?.lunch_shift !== "12" && body?.lunch_shift !== "13") return error("invalid lunch_shift", 400);
  const ok = await auth.updateAdminProfile(r.ctx.admin.admin_id, { lunch_shift: body.lunch_shift });
  return ok ? json({ ok: true, lunch_shift: body.lunch_shift }) : error("update failed", 500);
}
