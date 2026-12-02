import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

export const adminAuditRequestId = new AsyncLocalStorage<string>();

type RequestEvidence = {
  actor: string;
  role: string;
  request_id: string;
  method: string;
  route: string;
  targets: Record<string, string>;
};

type AuditDeps = {
  identify: (req: NextRequest) => Promise<{ admin_id: string; role: string } | null>;
  write: (stage: "started" | "finished", evidence: RequestEvidence, status?: number) => Promise<void>;
};

export function auditMutation<T extends unknown[]>(
  route: string,
  handler: (req: NextRequest, ...rest: T) => Promise<Response>,
  deps?: AuditDeps,
) {
  return async (req: NextRequest, ...rest: T): Promise<Response> => {
    const { identify, write } = deps ?? await requestAuditDeps();
    const admin = await identify(req);
    if (!admin) return Response.json({ detail: "unauthorized" }, { status: 401 });

    const targets: Record<string, string> = {};
    const url = route.includes("[") ? new URL(req.url) : null;
    const values = url?.pathname.split("/") ?? [];
    route.split("/").forEach((part, index) => {
      if (part.startsWith("[") && values[index]) {
        targets[part.slice(1, -1)] = (part === "[...segments]" ? values.slice(index).join("/") : values[index]).slice(0, 200);
      }
    });
    if (route === "/api/generations/[...segments]") {
      const generationId = url?.searchParams.get("gid");
      if (generationId && /^[A-Za-z0-9_-]{1,120}$/.test(generationId)) targets.generation_id = generationId;
    }
    const evidence: RequestEvidence = {
      actor: admin.admin_id, role: admin.role, request_id: randomUUID(), method: req.method, route, targets,
    };

    try {
      await write("started", evidence);
    } catch {
      console.error("[audit] cannot record admin request", evidence);
      return Response.json({ detail: "ระบบบันทึกกิจกรรมไม่พร้อม กรุณาลองใหม่", request_id: evidence.request_id }, { status: 503 });
    }

    return adminAuditRequestId.run(evidence.request_id, async () => {
      let status = 500;
      try {
        const response = await handler(req, ...rest);
        status = response.status;
        return response;
      } finally {
        try {
          await write("finished", evidence, status);
        } catch {
          // A persisted attempt can be reconciled. Avoid changing the result of a completed mutation.
          console.error("[audit] request result was not recorded", { ...evidence, status });
        }
      }
    });
  };
}

async function requestAuditDeps(): Promise<AuditDeps> {
  const [{ requireAuth }, { logAdminEvent }] = await Promise.all([
    import("../middleware/authorize"),
    import("./adminLogService"),
  ]);
  return {
    identify: async (req) => {
      const auth = await requireAuth(req);
      return auth.ok ? auth.ctx.admin : null;
    },
    write: (stage, evidence, status) => logAdminEvent({
      action_type: stage === "started" ? "admin.request_started" : "admin.request_finished",
      actor: evidence.actor,
      eventId: evidence.request_id,
      conversation_id: evidence.targets.conversationId,
      shop_id: evidence.targets.shopId,
      metadata: { ...evidence, http_status: status },
    }),
  };
}
