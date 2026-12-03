// botAutoTags — บอทติดแท็กแชทอัตโนมัติจาก botResp.intent + handoff_required
// owner เดียวของตาราง intent→แท็ก; เขียนลง test store (sandbox botworker) เท่านั้น ไม่แตะ status_conversation จริง
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { testStatusConversationService } from "./testStatusConversationService";

const BOT_TAGS: Record<string, { name: string; color: string }> = {
  product_recommend: { name: "ขอแนะนำสินค้า", color: "#2563eb" },
  product_spec: { name: "ถามสเปก/ราคา", color: "#0891b2" },
  compatibility_check: { name: "ถามความเข้ากันได้", color: "#7c3aed" },
  warranty_duration: { name: "ถามระยะประกัน", color: "#ca8a04" },
  warranty_claim: { name: "แจ้งเคลม/ซ่อม", color: "#dc2626" },
  general_question: { name: "ถามนโยบายร้าน", color: "#059669" },
  handoff: { name: "บอทตอบไม่ได้-รอแอดมิน", color: "#ea580c" },
};

const tagId = (key: string) => `bot:${key}`;

/** intent ของ classifier (greeting/other/ไม่รู้จัก = ไม่ติด) + handoff → รายการ key แท็ก */
export function botTagKeys(resp: { intent?: unknown; handoff_required?: boolean }): string[] {
  const raw = typeof resp.intent === "object" && resp.intent ? (resp.intent as { intent?: unknown }).intent : resp.intent;
  const keys = typeof raw === "string" && raw !== "handoff" && raw in BOT_TAGS ? [raw] : [];
  return resp.handoff_required ? [...keys, "handoff"] : keys;
}

/** สร้างนิยามแท็กถ้ายังไม่มี (id คงที่ → idempotent) แล้วติดแท็กลง test store ของ botworker — ไม่ throw (พังต้องไม่ขวางการตอบ) */
export async function applyBotTags(conversationId: string, resp: { intent?: unknown; handoff_required?: boolean }): Promise<void> {
  const keys = botTagKeys(resp);
  if (!keys.length) return;
  try {
    const defs = await getCollection(COLLECTIONS.chatTags);
    await Promise.all(keys.map((key) => defs.updateOne(
      { tag_id: tagId(key) },
      { $setOnInsert: { ...BOT_TAGS[key], created_by: "bot", created_at: new Date() } },
      { upsert: true },
    )));
    await testStatusConversationService.addTestBotTags(conversationId, "botworker", keys.map(tagId));
  } catch (e) {
    console.error("[botAutoTags]", e);
  }
}
