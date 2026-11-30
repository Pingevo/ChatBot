// GET /api/botworker/conversations/:id/events — ประวัติ event ของ parallel sandbox
// → botworker_events (accept/transfer/handoff/close/reopen/send/bot_*/workflow)
//   แยกจาก admin_logs จริง — หน้า /botworker อ่านตรงนี้เท่านั้น
export const dynamic = "force-dynamic";
import { NextRequest } from "next/server";
import { requirePageAccess } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { conversationService } from "@/backend/service/conversationService";
import { listBotworkerEvents, listBotworkerAssignmentEvents } from "@/backend/service/botworkerEventService";
import { getCollection, COLLECTIONS } from "@/backend/db/mongoClient";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ conversationId: string }> }
) {
  const r = await requirePageAccess(req, "botworker");
  if (!r.ok) return r.response;

  const { conversationId } = await params;
  const conv = await conversationService.getConversation(conversationId);
  if (!conv) return error("conversation not found", 404);

  const [events, assignmentEvents] = await Promise.all([
    listBotworkerEvents(conversationId, 200),
    listBotworkerAssignmentEvents(conversationId),
  ]);
  const adminIds = new Set<string>();
  for (const event of assignmentEvents) {
    if (event.actor && !["bot-worker", "workflow-engine", "bot"].includes(event.actor)) adminIds.add(event.actor);
    const metadata = event.metadata || {};
    for (const key of ["assigned_to", "to"]) {
      const id = metadata[key];
      if (typeof id === "string" && id) adminIds.add(id);
    }
  }
  const adminRows = adminIds.size
    ? await getCollection<{ admin_id: string; name?: string; username?: string }>(COLLECTIONS.admins)
        .then((coll) => coll.find({ admin_id: { $in: [...adminIds] } }, { projection: { admin_id: 1, name: 1, username: 1 } }).toArray())
    : [];
  const adminNames = new Map(adminRows.map((row) => [row.admin_id, row.name || row.username || row.admin_id]));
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
  const timeline_events = assignmentEvents.flatMap((event) => {
    const metadata = event.metadata || {};
    const assignedTo = typeof metadata.to === "string" ? metadata.to
      : typeof metadata.assigned_to === "string" ? metadata.assigned_to
      : undefined;
    const assignedName = (typeof metadata.to_name === "string" && metadata.to_name)
      || (assignedTo ? adminNames.get(assignedTo) : undefined)
      || (event.type === "accept" ? adminNames.get(event.actor) || event.actor.slice(0, 8) : undefined)
      || assignedTo?.slice(0, 8);
    let text: string | null = null;
    if (event.type === "reopen" && metadata.new_status === "bot") {
      text = "มอบหมายให้ Bot";
    } else if (event.type === "workflow" && metadata.action === "unassign_ticket") {
      text = "ยกเลิกการมอบหมาย";
    } else if (event.type === "accept" || event.type === "transfer" || ((event.type === "handoff" || event.type === "bot_handoff") && assignedName) || event.type === "backlog_assign" || (event.type === "reopen" && metadata.new_status === "open") || (event.type === "workflow" && metadata.action === "assign_ticket")) {
      text = assignedName ? `มอบหมายให้แอดมิน ${assignedName}`
        : event.type === "workflow" && metadata.action === "assign_ticket" ? "ส่งงานเข้าแถวรอแอดมิน"
        : null;
    } else if (event.type === "handoff" || event.type === "bot_handoff") {
      text = "ส่งงานเข้าแถวรอแอดมิน";
    }
    if (!text) return [];
    return [{
      id: `botworker-event:${event.event_id}`,
      text: `${text} เมื่อ ${formatDate.format(event.created_at)} เวลา ${formatTime.format(event.created_at)} น.`,
      timestamp: event.created_at.toISOString(),
    }];
  });
  return json({ events, timeline_events, total: events.length });
}
