// Auth logic — server-side only.
// Handles: SSO login, session, logout, admin CRUD.
// ⚠️ ระบบใช้ SSO ขององค์กร — ไม่มี signin/signup/reset/OTP ผ่าน API ของเราอีกต่อไม
import { Document } from "mongodb";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { hashPassword } from "../lib/password";
import {
  createSessionToken,
  verifySessionToken,
  hashToken,
} from "../lib/jwt";
import { serverConfig } from "../lib/config";
import { logAdminEvent } from "./adminLogService";
import { normalizeChatTextSize } from "../../lib/chatTextSize";
import type { ChatTextSize } from "../../lib/chatTextSize";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "../../lib/types";
import type { NotificationPreferences } from "../../lib/types";
import { itimeScheduleEnabledSync } from "./systemConfigService";

export interface AdminDoc extends Document {
  admin_id: string;
  email: string;
  username: string;
  name: string;
  role: string; // builtin: superadmin|admin|dev — เพิ่ม role ใหม่ได้ผ่าน /roles
  password_hash?: string;  // SSO-only — ไม่จำเป็นแล้ว แต่เก็บไว้สำหรับ admin เก่า
  active: boolean;
  // Phase 7.9 — admin เปิด/ปิดสถานะรับแชทของตัวเอง (ลาหยุด, พัก)
  is_accepting_chats?: boolean;
  lunch_shift?: "12" | "13";
  manual_chat_until?: Date;
  ot_accepting_date?: string;
  channels_access?: string[];
  bubble_color?: string; // ⚡ สี bubble ของ admin คนนี้ (hex)
  theme_preference?: "light" | "dark";
  chat_text_size?: ChatTextSize;
  notification_preferences?: NotificationPreferences;
  clickable_links_enabled?: boolean;
  failed_login_count?: number;
  locked_until?: Date | null;
  last_login_at?: Date | null;
  last_login_ip?: string;
  created_at: Date;
  created_by?: string;
  // Soft delete
  is_deleted?: boolean;
  deleted_at?: Date | null;
  deleted_by?: string;
}

export interface SafeAdmin {
  admin_id: string;
  email: string;
  username: string;
  name: string;
  role: string;
  channels_access: string[];
  active: boolean;
  is_accepting_chats?: boolean;
  lunch_shift?: "12" | "13";
  manual_chat_until?: string;
  ot_accepting_date?: string;
  bubble_color?: string; // ⚡ สี bubble ของ admin คนนี้ (hex)
  theme_preference: "light" | "dark";
  chat_text_size: ChatTextSize;
  notification_preferences?: NotificationPreferences;
  clickable_links_enabled?: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AdminSessionPresence {
  admin_id: string;
  expires_at: Date;
  revoked?: boolean;
}

function safeAdmin(admin: AdminDoc, options: { includeNotificationPreferences?: boolean; includeClickableLinks?: boolean } = {}): SafeAdmin {
  const safe: SafeAdmin = {
    admin_id: admin.admin_id,
    email: admin.email,
    username: admin.username,
    name: admin.name,
    role: admin.role,
    channels_access: admin.channels_access || [],
    active: admin.active ?? true,
    is_accepting_chats: itimeScheduleEnabledSync() && (!admin.manual_chat_until || admin.manual_chat_until.getTime() <= Date.now()) ? true : admin.is_accepting_chats ?? true,
    lunch_shift: admin.lunch_shift,
    manual_chat_until: admin.manual_chat_until?.toISOString(),
    ot_accepting_date: admin.ot_accepting_date,
    bubble_color: admin.bubble_color,
    theme_preference: admin.theme_preference === "dark" ? "dark" : "light",
    chat_text_size: normalizeChatTextSize(admin.chat_text_size),
    last_login_at: admin.last_login_at ? admin.last_login_at.toISOString() : null,
    created_at: admin.created_at ? admin.created_at.toISOString() : "",
  };
  if (options.includeNotificationPreferences) {
    safe.notification_preferences = admin.notification_preferences || DEFAULT_NOTIFICATION_PREFERENCES;
  }
  if (options.includeClickableLinks) {
    safe.clickable_links_enabled = admin.clickable_links_enabled === true;
  }
  return safe;
}

function genAdminId(): string {
  return "adm_" + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

// ---- Lookups ----

export async function getAdminByEmail(email: string): Promise<AdminDoc | null> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  return coll.findOne({ email: email.toLowerCase(), is_deleted: { $ne: true } });
}

export async function getAdminByUsername(username: string): Promise<AdminDoc | null> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  return coll.findOne({ username, is_deleted: { $ne: true } });
}

export async function getAdminById(adminId: string): Promise<AdminDoc | null> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  return coll.findOne({ admin_id: adminId });
}

// ---- Login tracking (SSO only — no password login) ----

export async function recordLoginSuccess(adminId: string, ip: string): Promise<void> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  await coll.updateOne(
    { admin_id: adminId },
    {
      $set: {
        failed_login_count: 0,
        locked_until: null,
        last_login_at: new Date(),
        last_login_ip: ip,
      },
    }
  );
}

// ---- Admin creation ----

export async function createAdmin(opts: {
  email: string;
  username: string;
  password?: string;  // SSO-only — ไม่จำเป็น แต่ SSO callback ยังส่ง random password มา (จะ unset ทีหลัง)
  name?: string;
  role?: string; // builtin: superadmin|admin|dev — custom roles เพิ่มผ่าน /roles
  createdBy?: string;
}): Promise<AdminDoc> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  const passwordHash = opts.password ? await hashPassword(opts.password) : undefined;
  const doc: AdminDoc = {
    admin_id: genAdminId(),
    email: opts.email.toLowerCase(),
    username: opts.username,
    name: opts.name || "",
    role: opts.role || "admin",
    ...(passwordHash ? { password_hash: passwordHash } : {}),
    active: true,
    is_accepting_chats: true, // Phase 7.9 — default รับแชทตั้งแต่สร้าง (กัน field หายทำ query สับสน)
    channels_access: [],
    failed_login_count: 0,
    locked_until: null,
    last_login_at: null,
    created_at: new Date(),
    created_by: opts.createdBy || "system",
  };
  await coll.insertOne(doc);
  await logAdminEvent({
    action_type: "user.create",
    actor: opts.createdBy || "system",
    metadata: { new_admin_id: doc.admin_id, username: doc.username, role: doc.role },
  });
  return doc;
}

// ---- Sessions ----

export async function createSession(
  token: string,
  adminId: string,
  exp: number,
  ip: string
): Promise<void> {
  const coll = await getCollection(COLLECTIONS.sessions);
  await coll.insertOne({
    token_hash: hashToken(token),
    admin_id: adminId,
    created_at: new Date(),
    expires_at: new Date(exp * 1000),
    last_activity_at: new Date(),
    ip,
    revoked: false,
  });
}

export async function getSession(token: string): Promise<{ admin_id: string } | null> {
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  const coll = await getCollection(COLLECTIONS.sessions);
  const doc = await coll.findOne({ token_hash: hashToken(token) });
  if (!doc) return null;
  if (doc.revoked) return null;
  return { admin_id: payload.admin_id };
}

export async function revokeSession(token: string): Promise<boolean> {
  const coll = await getCollection(COLLECTIONS.sessions);
  const result = await coll.updateOne(
    { token_hash: hashToken(token), revoked: false },
    { $set: { revoked: true, revoked_at: new Date() } }
  );
  return result.modifiedCount > 0;
}

export async function revokeAllSessions(adminId: string): Promise<number> {
  const coll = await getCollection(COLLECTIONS.sessions);
  const result = await coll.updateMany(
    { admin_id: adminId, revoked: false },
    { $set: { revoked: true, revoked_at: new Date() } }
  );
  return result.modifiedCount;
}

export async function updateSessionActivity(token: string): Promise<void> {
  const coll = await getCollection(COLLECTIONS.sessions);
  await coll.updateOne(
    { token_hash: hashToken(token) },
    { $set: { last_activity_at: new Date() } }
  );
}

export function onlineAdminIdsFromSessions(adminIds: string[], sessions: AdminSessionPresence[], now: Date): Set<string> {
  const requested = new Set(adminIds);
  return new Set(sessions
    .filter((session) => requested.has(session.admin_id) && session.revoked !== true && session.expires_at > now)
    .map((session) => session.admin_id));
}

export async function getOnlineAdminIds(adminIds: string[], now = new Date()): Promise<Set<string>> {
  if (!adminIds.length) return new Set();
  const coll = await getCollection<AdminSessionPresence>(COLLECTIONS.sessions);
  const sessions = await coll.find({
    admin_id: { $in: adminIds },
    revoked: { $ne: true },
    expires_at: { $gt: now },
  }).project<AdminSessionPresence>({ admin_id: 1, expires_at: 1, revoked: 1 }).toArray();
  return onlineAdminIdsFromSessions(adminIds, sessions, now);
}

// ---- Auth tokens (signup / reset) ----

// ---- User Management ----

export async function listAdmins(): Promise<SafeAdmin[]> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  const docs = await coll.find({ is_deleted: { $ne: true } }, { projection: { password_hash: 0 } }).toArray();
  return docs.map((admin) => safeAdmin(admin));
}

export async function toggleAdminActive(adminId: string, active: boolean): Promise<boolean> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  const result = await coll.updateOne({ admin_id: adminId }, { $set: { active } });
  if (result.modifiedCount > 0) {
    await logAdminEvent({
      action_type: "user.toggle_active",
      actor: adminId,
      metadata: { active },
    });
  }
  return result.modifiedCount > 0;
}

export async function updateAdminProfile(
  adminId: string,
  fields: {
    name?: string;
    username?: string;
    channels_access?: string[];
    is_accepting_chats?: boolean;
    lunch_shift?: "12" | "13";
    manual_chat_until?: Date;
    bubble_color?: string;
    theme_preference?: "light" | "dark";
    chat_text_size?: ChatTextSize;
    notification_preferences?: NotificationPreferences;
    clickable_links_enabled?: boolean;
    role?: string;
  }
): Promise<boolean> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  const update: Record<string, unknown> = {};
  if (fields.role !== undefined) update.role = fields.role;
  if (fields.name !== undefined) update.name = fields.name;
  if (fields.username !== undefined) update.username = fields.username;
  if (fields.channels_access !== undefined) update.channels_access = fields.channels_access;
  if (fields.is_accepting_chats !== undefined) update.is_accepting_chats = fields.is_accepting_chats;
  if (fields.lunch_shift !== undefined) update.lunch_shift = fields.lunch_shift;
  if (fields.manual_chat_until !== undefined) update.manual_chat_until = fields.manual_chat_until;
  if (fields.bubble_color !== undefined) update.bubble_color = fields.bubble_color;
  if (fields.theme_preference !== undefined) update.theme_preference = fields.theme_preference;
  if (fields.chat_text_size !== undefined) update.chat_text_size = fields.chat_text_size;
  if (fields.notification_preferences !== undefined) update.notification_preferences = fields.notification_preferences;
  if (fields.clickable_links_enabled !== undefined) update.clickable_links_enabled = fields.clickable_links_enabled;
  if (Object.keys(update).length === 0) return false;
  const result = await coll.updateOne({ admin_id: adminId }, { $set: update });
  if (result.modifiedCount > 0) {
    await logAdminEvent({
      action_type: "user.update",
      actor: adminId,
      metadata: { fields: update },
    });
  }
  return result.modifiedCount > 0;
}

export async function updateAdminAvailability(
  adminId: string,
  fields: {
    is_accepting_chats?: boolean;
    lunch_shift?: "12" | "13";
    manual_chat_until?: Date | null;
    ot_accepting_date?: string | null;
  },
): Promise<boolean> {
  const set: Record<string, unknown> = {};
  const unset: Record<string, ""> = {};
  if (fields.is_accepting_chats !== undefined) set.is_accepting_chats = fields.is_accepting_chats;
  if (fields.lunch_shift !== undefined) set.lunch_shift = fields.lunch_shift;
  if (fields.manual_chat_until !== undefined) {
    if (fields.manual_chat_until === null) unset.manual_chat_until = "";
    else set.manual_chat_until = fields.manual_chat_until;
  }
  if (fields.ot_accepting_date !== undefined) {
    if (fields.ot_accepting_date === null) unset.ot_accepting_date = "";
    else set.ot_accepting_date = fields.ot_accepting_date;
  }
  if (!Object.keys(set).length && !Object.keys(unset).length) return false;
  const update: Record<string, unknown> = {};
  if (Object.keys(set).length) update.$set = set;
  if (Object.keys(unset).length) update.$unset = unset;
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  const result = await coll.updateOne({ admin_id: adminId, is_deleted: { $ne: true } }, update);
  return result.matchedCount > 0;
}

export async function deleteAdmin(adminId: string, deletedBy?: string): Promise<boolean> {
  const coll = await getCollection<AdminDoc>(COLLECTIONS.admins);
  // Soft delete — never hard delete
  const result = await coll.updateOne(
    { admin_id: adminId, is_deleted: { $ne: true } },
    { $set: { is_deleted: true, deleted_at: new Date(), deleted_by: deletedBy, active: false } }
  );
  if (result.modifiedCount > 0) {
    await logAdminEvent({
      action_type: "user.delete",
      actor: deletedBy || "system",
      metadata: { deleted_admin_id: adminId, soft_delete: true },
    });
  }
  return result.modifiedCount > 0;
}

// ---- Public API ----

export const auth = {
  safeAdmin,
  getAdminByEmail,
  getAdminByUsername,
  getAdminById,
  recordLoginSuccess,
  createAdmin,
  createSessionToken,
  createSession,
  getSession,
  revokeSession,
  revokeAllSessions,
  updateSessionActivity,
  getOnlineAdminIds,
  listAdmins,
  toggleAdminActive,
  updateAdminProfile,
  updateAdminAvailability,
  deleteAdmin,
};

export { serverConfig };
