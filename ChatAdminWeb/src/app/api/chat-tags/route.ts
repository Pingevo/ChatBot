import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { auditMutation } from "@/backend/service/adminRequestAudit";
import { requireAuth, roleCanEdit } from "@/backend/middleware/authorize";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";
import { json, error, readJson } from "@/backend/lib/http";
import { invalidateConversationsCache } from "@/app/api/admin/conversations/route";
import { invalidateBotworkerCache } from "@/backend/service/botworkerConversationCache";

export const dynamic = "force-dynamic";

interface ChatTagDoc { tag_id: string; name: string; color: string; created_by: string; created_at: Date }

async function requireTagEdit(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth;
  const role = auth.ctx.admin.role;
  if (await roleCanEdit(role, "ticket") || await roleCanEdit(role, "botworker")) return auth;
  return { ok: false as const, response: error("forbidden", 403) };
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const coll = await getCollection<ChatTagDoc>(COLLECTIONS.chatTags);
  const rows = await coll.find({}, { projection: { _id: 0, tag_id: 1, name: 1, color: 1 } }).sort({ name: 1 }).toArray();
  return json({ rows, can_edit: (await requireTagEdit(req)).ok });
}

async function handlePOST(req: NextRequest) {
  const body = await readJson<{ name?: string; color?: string }>(req);
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const color = body?.color ?? "#64748b";
  if (!name || name.length > 30 || !/^#[0-9a-f]{6}$/i.test(color)) return error("invalid tag", 422);
  const auth = await requireTagEdit(req);
  if (!auth.ok) return auth.response;
  const coll = await getCollection<ChatTagDoc>(COLLECTIONS.chatTags);
  if (await coll.findOne({ name })) return error("tag name already exists", 409);
  const tag = { tag_id: randomUUID(), name, color, created_by: auth.ctx.admin.admin_id, created_at: new Date() };
  await coll.insertOne(tag);
  return json({ tag_id: tag.tag_id, name, color }, 201);
}

async function handleDELETE(req: NextRequest) {
  const tagId = new URL(req.url).searchParams.get("tag_id");
  if (!tagId) return error("invalid tag", 422);
  const auth = await requireTagEdit(req);
  if (!auth.ok) return auth.response;
  const tags = await getCollection<ChatTagDoc>(COLLECTIONS.chatTags);
  if (!(await tags.deleteOne({ tag_id: tagId })).deletedCount) return error("tag not found", 404);
  const status = await getCollection<{ tag_ids?: string[] }>(COLLECTIONS.statusConversation);
  await status.updateMany({ tag_ids: tagId }, { $pull: { tag_ids: tagId } });
  const testStatus = await getCollection<{ bot_tag_ids?: string[] }>(COLLECTIONS.testStatusConversation);
  await testStatus.updateMany({ bot_tag_ids: tagId }, { $pull: { bot_tag_ids: tagId } });
  invalidateConversationsCache();
  invalidateBotworkerCache();
  return json({ ok: true });
}

export const POST = auditMutation("/api/chat-tags", handlePOST);
export const DELETE = auditMutation("/api/chat-tags", handleDELETE);
