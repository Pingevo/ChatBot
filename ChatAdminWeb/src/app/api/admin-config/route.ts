import { auditMutation } from "@/backend/service/adminRequestAudit";
// GET /api/admin-config — ดึงค่าที่ admin แก้ได้ (buffer config + อนาคตเพิ่มได้)
// PUT /api/admin-config — อัปเดตค่าที่ admin แก้ได้ (requirePageEdit — superadmin/dev เท่านั้น, admin read-only)
//
// ต่างจาก /api/config (requirePageEdit "config" — dev เท่านั้น):
//   /api/config        = system config (dev เท่านั้น — สวิตช์อันตราย, bot URLs, polling)
//   /api/admin-config  = admin config (admin อ่านได้, superadmin/dev แก้ได้ — buffer, และ settings ที่ปลอดภัยอื่นๆ)
import { NextRequest } from "next/server";
import { requirePageAccess, requirePageEdit } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { systemConfigService, ADMIN_CONFIGURABLE_KEYS } from "@/backend/service/systemConfigService";
import { validateScheduleConfig, type ScheduleConfig } from "@/backend/service/itimeScheduleService";
import { logAdminEvent } from "@/backend/service/adminLogService";

export async function GET(req: NextRequest) {
  const r = await requirePageAccess(req, "admin-config");
  if (!r.ok) return r.response;

  const config = await systemConfigService.getAdminConfig();
  return json({
    config,
    editableKeys: ADMIN_CONFIGURABLE_KEYS,
  });
}

async function handlePUT(req: NextRequest) {
  const r = await requirePageEdit(req, "admin-config");
  if (!r.ok) return r.response;

  const body = await readJson<Record<string, unknown>>(req);
  if (!body) return error("invalid body");

  // กรองเฉพาะ keys ที่ admin แก้ได้ (ป้องกันส่ง field อันตรายมา)
  const allowedSet = new Set<string>(ADMIN_CONFIGURABLE_KEYS);
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (allowedSet.has(key)) {
      // ตรวจค่าเบื้องต้น
  if (key === "bot_buffer_window_ms" || key === "bot_buffer_max_messages" ||
        key === "bot_buffer_window_media_ms" || key === "bot_buffer_max_media_messages" ||
        key === "bot_concurrency_limit") {
        const num = Number(value);
        if (isNaN(num) || num < 1) {
          return error(`Field "${key}" must be a positive number`, 400);
        }
        if (key === "bot_buffer_window_ms" && (num < 1000 || num > 30000)) {
          return error(`Field "${key}" must be between 1000 and 30000`, 400);
        }
        if (key === "bot_buffer_max_messages" && (num < 1 || num > 20)) {
          return error(`Field "${key}" must be between 1 and 20`, 400);
        }
        // ⚡ Phase 1F — media buffer validation
        if (key === "bot_buffer_window_media_ms" && (num < 3000 || num > 60000)) {
          return error(`Field "${key}" must be between 3000 and 60000`, 400);
        }
        if (key === "bot_buffer_max_media_messages" && (num < 3 || num > 30)) {
          return error(`Field "${key}" must be between 3 and 30`, 400);
        }
        // ⚡ Phase 2Q — concurrency limit validation
        if (key === "bot_concurrency_limit" && (num < 1 || num > 500)) {
          return error(`Field "${key}" must be between 1 and 500`, 400);
        }
        filtered[key] = num;
      } else if (key === "bot_buffer_enabled" || key === "workflow_enabled") {
        filtered[key] = Boolean(value);
      } else if (key === "workflow_run_timeout_ms") {
        const num = Number(value);
        if (isNaN(num) || num < 60000 || num > 86400000) {
          return error(`Field "${key}" must be between 60000 and 86400000`, 400);
        }
        filtered[key] = num;
      } else if (key === "business_hours_start" || key === "business_hours_end") {
        if (typeof value !== "string") return error(`Field "${key}" must be a string`, 400);
        filtered[key] = value;
      } else if (key === "ot_gap_minutes") {
        if (typeof value !== "number") return error("Field \"ot_gap_minutes\" must be a number", 400);
        filtered[key] = value;
      } else {
        filtered[key] = value;
      }
    }
  }

  if (Object.keys(filtered).length === 0) {
    return error("no valid fields to update", 400);
  }

  if (["business_hours_start", "business_hours_end", "ot_gap_minutes"].some((key) => key in filtered)) {
    const current = await systemConfigService.getAdminConfig();
    const scheduleConfig: ScheduleConfig = {
      business_hours_start: current.business_hours_start,
      business_hours_end: current.business_hours_end,
      ot_gap_minutes: current.ot_gap_minutes,
    };
    const updates: Partial<ScheduleConfig> = {};
    if ("business_hours_start" in filtered) updates.business_hours_start = filtered.business_hours_start as string;
    if ("business_hours_end" in filtered) updates.business_hours_end = filtered.business_hours_end as string;
    if ("ot_gap_minutes" in filtered) updates.ot_gap_minutes = filtered.ot_gap_minutes as number;
    const validation = validateScheduleConfig(scheduleConfig, updates);
    if (!validation.ok) return error(validation.error, 400);
    if ("business_hours_start" in filtered) filtered.business_hours_start = validation.value.business_hours_start;
    if ("business_hours_end" in filtered) filtered.business_hours_end = validation.value.business_hours_end;
    if ("ot_gap_minutes" in filtered) filtered.ot_gap_minutes = validation.value.ot_gap_minutes;
  }

  const updatedBy = r.ctx.admin.username || r.ctx.admin.email || "admin";
  const updated = await systemConfigService.updateAdminConfig(filtered, updatedBy);

  await logAdminEvent({
    action_type: "admin_config.update",
    actor: r.ctx.admin.admin_id,
    metadata: { changes: filtered, updated_by: updatedBy },
  });

  return json({ ok: true, config: updated });
}

export const PUT = auditMutation("/api/admin-config", handlePUT);
