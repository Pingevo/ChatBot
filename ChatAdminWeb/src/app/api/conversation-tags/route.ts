import { NextRequest } from "next/server";
import { auditMutation } from "@/backend/service/adminRequestAudit";
import { requirePageEdit } from "@/backend/middleware/authorize";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";
import { testStatusConversationService } from "@/backend/service/testStatusConversationService";
import { statusConversationService } from "@/backend/service/statusConversationService";
import { json, error, readJson } from "@/backend/lib/http";
import { invalidateConversationsCache } from "@/app/api/admin/conversations/route";
import { invalidateBotworkerCache } from "@/backend/service/botworkerConversationCache";

export const dynamic = "force-dynamic";

async function handlePATCH(req: NextRequest) {
  const body = await readJson<{ scope?: string; conversation_id?: string; tag_id?: string; on?: boolean; clear?: boolean }>(req);
  if (!body || (body.scope !== "tickets" && body.scope !== "botworker") ||
      typeof body.conversation_id !== "string" || !body.conversation_id ||
      (body.clear !== true && (typeof body.tag_id !== "string" || !body.tag_id || typeof body.on !== "boolean"))) {
    return error("invalid tag request", 422);
  }
  const auth = await requirePageEdit(req, body.scope === "tickets" ? "ticket" : "botworker");
  if (!auth.ok) return auth.response;
  const conversations = await getCollection<{ conversation_id: string; platform: string }>(COLLECTIONS.conversations);
  const conversation = await conversations.findOne({ conversation_id: body.conversation_id }, { projection: { platform: 1 } });
  if (!conversation) return error("conversation not found", 404);
  const admin = auth.ctx.admin;
  const channels = admin.channels_access || [];
  if (admin.role !== "superadmin" && admin.role !== "dev" && channels.length && !channels.includes(conversation.platform)) {
    return error("forbidden conversation channel", 403);
  }
  if (body.clear) {
    await statusConversationService.clearConversationTags(body.conversation_id);
    if (body.scope === "botworker") await testStatusConversationService.clearTestBotTags(body.conversation_id, "botworker");
  } else {
    if (body.on && !(await (await getCollection(COLLECTIONS.chatTags)).findOne({ tag_id: body.tag_id }))) {
      return error("tag not found", 404);
    }
    await statusConversationService.setConversationTag(body.conversation_id, body.tag_id!, body.on!);
    if (body.scope === "botworker" && !body.on) await testStatusConversationService.removeTestBotTag(body.conversation_id, "botworker", body.tag_id!);
  }
  invalidateConversationsCache();
  invalidateBotworkerCache();
  return json({ ok: true });
}

export const PATCH = auditMutation("/api/conversation-tags", handlePATCH);
