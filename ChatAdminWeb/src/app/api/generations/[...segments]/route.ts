import { logAdminEvent } from "@/backend/service/adminLogService";
import { auditMutation } from "@/backend/service/adminRequestAudit";
// Python-owned generation tooling; v4 requests stop here without forwarding to the bot.
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { serverConfig } from "@/backend/lib/config";
import { getChatEngine } from "@/backend/service/systemConfigService";

type RouteContext = { params: Promise<{ segments: string[] }> };

async function proxy(req: NextRequest, context: RouteContext, method: "GET" | "POST") {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const { segments } = await context.params;
  const first = segments[0] || "";

  if (await getChatEngine() === "v4") {
    if (first === "list") return json({ active: "", previous: "", runs: [], unavailable: true });
    if (first === "pending") return json({ runs: [], unavailable: true });
    return error("Python generation tools require a Python chat engine", 409);
  }

  const suffix = ["list", "pending"].includes(first)
    ? ""
    : `/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
  const base = serverConfig.chatbotBaseUrls.shopee.replace(/\/$/, "");
  const target = `${base}/admin/generations${suffix}${req.nextUrl.search}`;
  const headers = new Headers({
    "X-Internal-Secret": serverConfig.chatbotInternalSecret,
    "X-Admin-Id": auth.ctx.admin.admin_id,
    "X-Admin-Name": encodeURIComponent(auth.ctx.admin.name || ""),
  });
  let body: string | undefined;
  if (method === "POST") {
    body = await req.text();
    headers.set("Content-Type", req.headers.get("content-type") || "application/json");
  }
  let upstream: Response;
  try {
    upstream = await fetch(target, { method, headers, ...(body ? { body } : {}) });
  } catch (cause) {
    console.error("[generations-proxy] upstream error:", cause instanceof Error ? cause.message : String(cause));
    return error("generation service unavailable", 502);
  }
  if (method === "POST") {
    const data = await upstream.clone().json().catch(() => null);
    const field = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(v) ? v : undefined;
    await logAdminEvent({
      action_type: "generation.command", actor: auth.ctx.admin.admin_id,
      metadata: { command: field(first), generation_id: field(data?.gid ?? data?.to ?? req.nextUrl.searchParams.get("gid")),
        expected_active: field(req.nextUrl.searchParams.get("expected_active")), result: field(data?.result), http_status: upstream.status },
    });
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.delete("transfer-encoding");
  return new NextResponse(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export async function GET(req: NextRequest, context: RouteContext) {
  return proxy(req, context, "GET");
}

async function handlePOST(req: NextRequest, context: RouteContext) {
  return proxy(req, context, "POST");
}

export const POST = auditMutation("/api/generations/[...segments]", handlePOST);
