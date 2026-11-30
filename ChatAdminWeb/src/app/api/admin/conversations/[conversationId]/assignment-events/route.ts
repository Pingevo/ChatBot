export const dynamic = "force-dynamic";
import { NextRequest } from "next/server";
import { requirePageAccess } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";
import { conversationService } from "@/backend/service/conversationService";
import { listConversationAssignmentEvents } from "@/backend/service/adminLogService";
import type { AdminLogDoc } from "@/backend/service/adminLogService";
import type { ChatMessage } from "@/lib/types";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const access = await requirePageAccess(req, "tickets");
  if (!access.ok) return access.response;

  const { conversationId } = await params;
  const conversation = await conversationService.getConversation(conversationId);
  if (!conversation) return error("conversation not found", 404);

  const logs = await listConversationAssignmentEvents(conversationId);
  const adminIds = new Set<string>();
  for (const log of logs) {
    if (log.target_admin_id) adminIds.add(log.target_admin_id);
    const assignedTo = log.metadata?.assigned_to;
    if (typeof assignedTo === "string" && assignedTo) adminIds.add(assignedTo);
  }
  const admins = adminIds.size
    ? await getCollection<{ admin_id: string; name?: string; username?: string }>(COLLECTIONS.admins)
        .then((coll) => coll.find({ admin_id: { $in: [...adminIds] } }, { projection: { admin_id: 1, name: 1, username: 1 } }).toArray())
    : [];
  const adminNames = new Map(admins.map((admin) => [admin.admin_id, admin.name || admin.username || admin.admin_id.slice(0, 8)]));
  const formatDate = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const formatTime = new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const seenTransitionIds = new Set<string>();
  const handoffTransitionIds = new Set(logs.filter((log) => log.action_type === "conversation.handoff")
    .map((log) => log.metadata?.message_id).filter((id): id is string => typeof id === "string"));
  const events: ChatMessage[] = [];

  for (const log of logs) {
    const metadata = log.metadata || {};
    const transitionId = typeof metadata.message_id === "string" ? metadata.message_id : undefined;
    if (transitionId && handoffTransitionIds.has(transitionId) && log.action_type === "chat_assigned") continue;
    if (transitionId && seenTransitionIds.has(transitionId)) continue;
    if (transitionId) seenTransitionIds.add(transitionId);

    const assignedTo = log.target_admin_id || (typeof metadata.assigned_to === "string" ? metadata.assigned_to : undefined);
    let text: string | null = null;
    if (log.action_type === "chat_assigned" || log.action_type === "chat_reassigned") {
      text = assignedTo ? `มอบหมายให้แอดมิน ${adminNames.get(assignedTo) || assignedTo.slice(0, 8)}` : null;
    } else if (log.action_type === "conversation.handoff") {
      if (metadata.outcome === "assigned") {
        text = assignedTo ? `มอบหมายให้แอดมิน ${adminNames.get(assignedTo) || assignedTo.slice(0, 8)}` : null;
      } else if (metadata.outcome === "queued" || (!assignedTo && metadata.new_status === "handoff")) {
        text = "ส่งงานเข้าแถวรอแอดมิน";
      }
    } else if (log.action_type === "conversation.status_change" && metadata.new_status === "bot") {
      text = "มอบหมายให้ Bot";
    } else if (log.action_type === "conversation.open" && (metadata.new_status === "bot" || (log.actor === "bot" && metadata.reopen_reason === "customer_inbound"))) {
      text = "มอบหมายให้ Bot";
    }
    if (!text) continue;

    events.push({
      id: `assignment:${String((log as AdminLogDoc & { _id?: unknown })._id || `${log.action_type}:${log.timestamp.getTime()}`)}`,
      role: "system",
      text: `${text} เมื่อ ${formatDate.format(log.timestamp)} เวลา ${formatTime.format(log.timestamp)} น.`,
      timestamp: log.timestamp.toISOString(),
    });
  }

  return json({ events });
}
