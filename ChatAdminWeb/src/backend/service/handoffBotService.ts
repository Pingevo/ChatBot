// handoffBotService — handoff bot: v4 ติด flag handoff+reason → เลือกข้อความ "ขอข้อมูลลูกค้า" ตาม reason
//   playbook อยู่ใน Mongo handoff_playbooks (_id = handoff_reason) แยกจากบอทสินค้า (v4) โดยสิ้นเชิง
//   ข้อความขอครั้งเดียว → เข้าคิวผู้ตรวจ (ไม่ส่งตรง) → ส่งแอดมินทันที; จากนั้นบอทเงียบ (skip_assigned)
//   fields ไม่ว่าง → LLM เกลาคำให้ไม่ซ้ำ (เนื้อหาเท่าเดิม) · LLM ล้ม/ว่าง → fallback_text คงที่
import { getCollection } from "../db/mongoClient";
import { randomUUID } from "node:crypto";
import type { BotCallResponse } from "./botCallService";
import { generateText, type UsageContext } from "./llmTextService";

const COLLECTION = "handoff_playbooks";

export interface PlaybookDoc {
  _id: string;          // handoff_reason
  enabled: boolean;
  label: string;        // ชื่อเคส เช่น "เคลม/แจ้งปัญหาสินค้า"
  fields: string[];     // ข้อมูลที่ต้องขอ (ว่าง = ข้อความคงที่ ไม่เรียก LLM)
  closing: string;      // ใจความที่ต้องบอกลูกค้าตอนท้าย
  fallback_text: string;
}

/** playbook ที่เปิดใช้ของ reason นี้ — ไม่มี/ปิด → null (ผู้เรียกใช้คำตอบ v4 เดิม) */
export async function getPlaybook(reason?: string): Promise<PlaybookDoc | null> {
  if (!reason) return null;
  const coll = await getCollection<PlaybookDoc>(COLLECTION);
  const doc = await coll.findOne({ _id: reason, enabled: true } as never);
  return doc?.fallback_text?.trim() ? doc : null;
}

const SYSTEM = [
  "คุณคือแอดมินร้านค้าออนไลน์ที่เขียนข้อความถึงลูกค้าในแชท ภาษาไทย สุภาพ เป็นกันเอง ลงท้ายด้วย \"ครับ\"",
  "หน้าที่: เขียนข้อความเดียวเพื่อขอข้อมูลจากลูกค้าตามรายการที่ให้ ต้องขอครบทุกข้อ ห้ามเพิ่มหรือตัดหัวข้อ",
  "ปิดท้ายตามใจความที่ให้เท่านั้น ห้ามสัญญาเวลา เงื่อนไข ราคา นโยบาย หรือข้อมูลอื่นที่ไม่ได้ให้",
  "ถ้ามีรายการวิธีที่ลูกค้าลองแล้วแต่ไม่หาย: ขอบคุณสั้นๆ ที่ลองทำตาม ห้ามแนะนำวิธีแก้ใหม่หรือวิธีเดิมซ้ำ ห้ามรับปากเรื่องการรับประกัน",
  "ใส่รายการข้อมูลเป็นข้อๆ ขึ้นบรรทัดใหม่ ไม่ใช้ตาราง ไม่ใช้ markdown หัวข้อ ไม่ใส่เครื่องหมาย ||| เปลี่ยนสำนวนทุกครั้ง",
].join("\n");

/** วิธีที่ลูกค้าลองแล้ว (จาก v4) เข้า prompt — จำกัดจำนวน/ความยาว */
const tried = (attempts?: string[]) =>
  attempts?.length ? `\nวิธีที่ลูกค้าลองแล้วแต่ยังไม่หาย:\n${attempts.slice(0, 10).map((a) => `- ${a.slice(0, 200)}`).join("\n")}` : "";

/** ข้อความขอข้อมูล: LLM เกลาคำ (เนื้อหาเดิม) หรือ fallback_text เมื่อไม่มี fields / LLM ล้ม */
export async function composeAsk(pb: PlaybookDoc, usage: Omit<UsageContext, "path">, attempts?: string[]): Promise<{ text: string; source: "llm" | "fallback" }> {
  if (pb.fields.length) {
    try {
      const text = (await generateText({
        system: SYSTEM,
        usage: { ...usage, path: "handoff_ask" },
        temperature: 0.7, // สำนวนต่างกันพอ แต่ไม่หลุดคำ (0.9 เคยได้คำแปลกปน)
        prompt: `เคส: ${pb.label}\nข้อมูลที่ต้องขอ:\n${pb.fields.map((f, i) => `${i + 1}. ${f}`).join("\n")}\nใจความปิดท้าย: ${pb.closing}${tried(attempts)}`,
      })).replace(/\|\|\|/g, "").trim();
      if (text) return { text, source: "llm" };
    } catch {
      // fall through → fallback_text (handoff ต้องไม่ล้มเพราะ LLM)
    }
  }
  return { text: pb.fallback_text, source: "fallback" };
}

export async function composeHandoffReply(
  response: Partial<Pick<BotCallResponse, "answer" | "reason" | "handoff_reason" | "request_id" | "troubleshooting_attempts">>,
  usage: Omit<UsageContext, "path" | "request_id">,
) {
  const playbook = await getPlaybook(response.handoff_reason || response.reason);
  const requestId = response.request_id || randomUUID().slice(0, 12);
  const ask = playbook
    ? await composeAsk(playbook, { ...usage, request_id: requestId }, response.troubleshooting_attempts)
    : null;
  return {
    answer: ask?.text || response.answer?.trim() || "ขออนุญาตให้เจ้าหน้าที่ตรวจสอบคำถามนี้เพิ่มเติมนะคะ",
    ...(ask ? { source: `handoff_bot_${ask.source}`, request_id: requestId } : {}),
  };
}
