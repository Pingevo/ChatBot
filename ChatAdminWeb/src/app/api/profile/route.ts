import { auditMutation } from "@/backend/service/adminRequestAudit";
// PATCH /api/profile — update own profile and per-admin appearance preference
// POST  /api/profile/password — change own password (requires OTP verification)
import { NextRequest } from "next/server";
import { requireAuth } from "@/backend/middleware/authorize";
import { json, error, readJson } from "@/backend/lib/http";
import { auth } from "@/backend/service/authService";
import { isChatTextSize, type ChatTextSize } from "@/lib/chatTextSize";
import type { NotificationPreferences } from "@/lib/types";

async function handlePATCH(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;

  const body = await readJson<{
    name?: string;
    channels_access?: string[];
    bubble_color?: string;
    theme_preference?: "light" | "dark";
    chat_text_size?: unknown;
    notification_preferences?: unknown;
    clickable_links_enabled?: unknown;
  }>(req).catch(() => null);
  if (!body) return error("invalid body", 400);

  const updates: {
    name?: string;
    channels_access?: string[];
    bubble_color?: string;
    theme_preference?: "light" | "dark";
    chat_text_size?: ChatTextSize;
    notification_preferences?: NotificationPreferences;
    clickable_links_enabled?: boolean;
  } = {};
  if (typeof body.name === "string" && body.name.trim()) updates.name = body.name.trim();
  if (Array.isArray(body.channels_access)) updates.channels_access = body.channels_access;
  // ⚡ สี bubble — validate เป็น hex 7 ตัว (#RRGGBB)
  if (typeof body.bubble_color === "string") {
    const hex = body.bubble_color.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
      updates.bubble_color = hex;
    } else if (hex === "") {
      updates.bubble_color = ""; // เคลียร์กลับเป็น default
    }
  }
  if (body.theme_preference !== undefined) {
    if (body.theme_preference !== "light" && body.theme_preference !== "dark") {
      return error("invalid theme_preference", 400);
    }
    updates.theme_preference = body.theme_preference;
  }
  if (body.chat_text_size !== undefined) {
    if (!isChatTextSize(body.chat_text_size)) {
      return error("invalid chat_text_size", 400);
    }
    updates.chat_text_size = body.chat_text_size;
  }
  if (body.clickable_links_enabled !== undefined) {
    if (typeof body.clickable_links_enabled !== "boolean") {
      return error("invalid clickable_links_enabled", 400);
    }
    updates.clickable_links_enabled = body.clickable_links_enabled;
  }
  if (body.notification_preferences !== undefined) {
    const preferences = body.notification_preferences;
    if (!preferences || typeof preferences !== "object" || Array.isArray(preferences)) {
      return error("invalid notification_preferences", 400);
    }
    const value = preferences as Record<string, unknown>;
    if (typeof value.newTicket !== "boolean" || typeof value.handoff !== "boolean" || typeof value.unanswered !== "boolean") {
      return error("invalid notification_preferences", 400);
    }
    updates.notification_preferences = {
      newTicket: value.newTicket,
      handoff: value.handoff,
      unanswered: value.unanswered,
    };
  }

  if (Object.keys(updates).length === 0) return error("no fields to update", 400);

  const ok = await auth.updateAdminProfile(r.ctx.admin.admin_id, updates);
  if (!ok) return error("update failed", 500);
  return json({ ok: true });
}

export const PATCH = auditMutation("/api/profile", handlePATCH);
