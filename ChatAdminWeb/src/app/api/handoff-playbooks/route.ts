import { auditMutation } from "@/backend/service/adminRequestAudit";
// /api/handoff-playbooks — Case Playbook ของ handoff bot (collection handoff_playbooks, _id = handoff_reason)
//   GET  → ทั้งหมด (ดูได้ทุก role ที่ login)
//   PUT  → upsert 1 playbook (ต้องมีสิทธิ์แก้หน้า KB) + audit log
// ข้อความสุดท้ายถึงลูกค้ายังต้องผ่านผู้ตรวจ (BotWorker) — ที่นี่แก้แค่ "รูปแบบ/ข้อมูลที่ขอ"
import { NextRequest } from "next/server";
import { requireAuth, requirePageEdit } from "@/backend/middleware/authorize";
import { json, error } from "@/backend/lib/http";
import { getCollection } from "@/backend/db/mongoClient";
import { logAdminEvent } from "@/backend/service/adminLogService";

export const dynamic = "force-dynamic";
const COLL = "handoff_playbooks";
const ID_RE = /^[a-z][a-z0-9_]{2,59}$/;

export async function GET(req: NextRequest) {
  const r = await requireAuth(req);
  if (!r.ok) return r.response;
  const docs = await (await getCollection(COLL)).find({}).sort({ _id: 1 }).toArray();
  return json({ playbooks: docs.map(({ _id, ...d }) => ({ id: String(_id), ...d })) });
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function handlePUT(req: NextRequest) {
  const r = await requirePageEdit(req, "kb");
  if (!r.ok) return r.response;
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return error("invalid body", 400); }

  const id = str(b.id, 60);
  if (!ID_RE.test(id)) return error("id (handoff_reason) ต้องเป็น a-z 0-9 _ ยาว 3-60", 422);
  const fields = (Array.isArray(b.fields) ? b.fields : []).map((f) => str(f, 120)).filter(Boolean).slice(0, 12);
  const fallback_text = str(b.fallback_text, 4000);
  if (!fallback_text) return error("ต้องมีข้อความคงที่ (fallback_text)", 422);
  const order_field = str(b.order_field, 120);
  if (order_field && !fields.includes(order_field)) return error("order_field ต้องเป็นหนึ่งในหัวข้อที่ขอ", 422);

  const doc = {
    enabled: b.enabled !== false,
    label: str(b.label, 80) || id,
    fields,
    closing: str(b.closing, 300),
    fallback_text,
    order_field,
    ack_text: str(b.ack_text, 1000),
    style_hint: str(b.style_hint, 500),
    updated_at: new Date(),
    updated_by: r.ctx.admin.admin_id,
  };
  const coll = await getCollection(COLL);
  const res = await coll.updateOne({ _id: id as never }, { $set: doc }, { upsert: true });
  await logAdminEvent({
    action_type: res.upsertedCount ? "kb.create" : "kb.update",
    actor: r.ctx.admin.admin_id,
    metadata: { corpus: "handoff_playbook", id, enabled: doc.enabled, fields: fields.length },
  });
  return json({ id, created: !!res.upsertedCount });
}

export const PUT = auditMutation("/api/handoff-playbooks", handlePUT);
