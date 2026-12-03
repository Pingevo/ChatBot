// handoffBotService — handoff bot: v4 ติด flag handoff+reason → เลือกข้อความ "ขอข้อมูลลูกค้า" ตาม reason
//   playbook อยู่ใน Mongo handoff_playbooks (_id = handoff_reason) แยกจากบอทสินค้า (v4) โดยสิ้นเชิง
//   ข้อความขอครั้งเดียว → เข้าคิวผู้ตรวจ (ไม่ส่งตรง) → ส่งแอดมินทันที; จากนั้นบอทเงียบ (skip_assigned)
//   fields ไม่ว่าง → LLM เกลาคำให้ไม่ซ้ำ (เนื้อหาเท่าเดิม) · LLM ล้ม/ว่าง → fallback_text คงที่
//   จุดเรียกเดียว: botCallService.dispatchChatEngine (v4) → applyHandoffReply — ทุกหน้าได้พฤติกรรมเดียวกัน
import { getCollection } from "../db/mongoClient";
import { randomUUID } from "node:crypto";
import type { BotCallResponse } from "./botCallService";
import { generateText, type UsageContext } from "./llmTextService";
import { assignmentService } from "./assignmentService";
import { bangkokDate, getItimeSchedule } from "./itimeScheduleService";
import { getSystemConfig } from "./systemConfigService";

const COLLECTION = "handoff_playbooks";

export const HANDOFF_DEFAULT_ANSWER = "ขออนุญาตให้เจ้าหน้าที่ตรวจสอบคำถามนี้เพิ่มเติมนะคะ";
const DEFAULT_ACK = "ได้รับข้อมูลแล้วครับ เดี๋ยวส่งเรื่องให้แอดมินดูแลต่อให้นะครับ";

export function unavailableHandoffAnswer(now: Date, businessHours = { start: "09:00", end: "18:00" }): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const current = `${parts.find((part) => part.type === "hour")?.value || "00"}:${parts.find((part) => part.type === "minute")?.value || "00"}`;
  return current < businessHours.start || current >= businessHours.end
    ? `ขณะนี้อยู่นอกเวลาทำการ ${businessHours.start}–${businessHours.end} น. ระบบรับเรื่องไว้แล้ว เจ้าหน้าที่จะติดต่อกลับเมื่อพร้อมให้บริการครับ`
    : "ขณะนี้ยังไม่มีเจ้าหน้าที่พร้อมรับแชท ระบบรับเรื่องไว้แล้ว เจ้าหน้าที่จะติดต่อกลับเมื่อพร้อมให้บริการครับ";
}

export interface PlaybookDoc {
  _id: string;          // handoff_reason
  enabled: boolean;
  label: string;        // ชื่อเคส เช่น "เคลม/แจ้งปัญหาสินค้า"
  fields: string[];     // ข้อมูลที่ต้องขอ (ว่าง = ข้อความคงที่ ไม่เรียก LLM)
  closing: string;      // ใจความที่ต้องบอกลูกค้าตอนท้าย
  fallback_text: string; // ข้อความคงที่ (ใช้เมื่อไม่มี fields หรือ LLM ล้ม); `|||` = แยกบับเบิล
  order_field?: string; // ชื่อหัวข้อใน fields ที่เป็นเลขออเดอร์ — v4 แนบ order_reference มาแล้วจะไม่ขอซ้ำ
  ack_text?: string;    // ใช้เมื่อ order_reference ที่ได้มาครบทุกข้อมูลที่ต้องขอแล้ว
  style_hint?: string;  // แนวน้ำเสียง/รูปแบบที่อยากได้ (ส่งให้ LLM; ไม่ขัดกับข้อห้ามใน SYSTEM)
}

/** playbook ที่เปิดใช้ของ reason นี้ — ไม่มี/ปิด → null (ผู้เรียกใช้คำตอบ v4 เดิม) */
export async function getPlaybook(reason?: string): Promise<PlaybookDoc | null> {
  if (!reason) return null;
  const coll = await getCollection<PlaybookDoc>(COLLECTION);
  const doc = await coll.findOne({ _id: reason, enabled: true } as never);
  return doc?.fallback_text?.trim() ? { ...doc, fields: Array.isArray(doc.fields) ? doc.fields : [] } : null;
}

// กฎที่ "มีเงื่อนไข" ใส่เฉพาะเมื่อใช้จริง — ใส่ไว้เสมอทำให้โมเดลเล็กหลอน (เคยขอบคุณที่ "ให้เลขออเดอร์มาแล้ว" ทั้งที่ยังไม่ได้ให้ ~20%)
const SYSTEM_BASE = [
  "คุณคือแอดมินร้านค้าออนไลน์ที่เขียนข้อความถึงลูกค้าในแชท ภาษาไทย สุภาพ เป็นกันเอง ลงท้ายด้วย \"ครับ\"",
  "หน้าที่: เขียนข้อความเดียวเพื่อขอข้อมูลจากลูกค้าตามรายการที่ให้ ต้องขอครบทุกข้อ ห้ามเพิ่มหรือตัดหัวข้อ",
  "ปิดท้ายตามใจความที่ให้เท่านั้น ห้ามสัญญาเวลา เงื่อนไข ราคา นโยบาย หรือข้อมูลอื่นที่ไม่ได้ให้",
  "ห้ามกล่าวขอบคุณหรืออ้างถึงข้อมูลใดๆ ที่ไม่ได้ระบุไว้ในรายการข้างล่างว่าลูกค้าให้มาแล้ว",
  "ใส่รายการข้อมูลเป็นข้อๆ ขึ้นบรรทัดใหม่ ไม่ใช้ตาราง ไม่ใช้ markdown หัวข้อ ไม่ใส่เครื่องหมาย ||| เปลี่ยนสำนวนทุกครั้ง",
];
const RULE_ATTEMPTS = "ลูกค้าลองวิธีแก้แล้วแต่ไม่หาย: ขอบคุณสั้นๆ ที่ลองทำตาม ห้ามแนะนำวิธีแก้ใหม่หรือวิธีเดิมซ้ำ ห้ามรับปากเรื่องการรับประกัน";
const RULE_ORDER_GIVEN = "ลูกค้าให้เลขออเดอร์มาแล้ว: ขอบคุณสั้นๆ ห้ามขอเลขออเดอร์ซ้ำ ห้ามระบุว่าตรวจเลขนั้นแล้วหรือยืนยันสิทธิ์ใดๆ";
const RULE_STYLE = "ทำตามแนวทางน้ำเสียง/รูปแบบที่ให้ได้ ตราบที่ไม่ขัดกับข้อห้ามข้างต้น";

/** วิธีที่ลูกค้าลองแล้ว (จาก v4) เข้า prompt — จำกัดจำนวน/ความยาว */
const tried = (attempts?: string[]) =>
  attempts?.length ? `\nวิธีที่ลูกค้าลองแล้วแต่ยังไม่หาย:\n${attempts.slice(0, 10).map((a) => `- ${a.slice(0, 200)}`).join("\n")}` : "";

/** ข้อความคงที่ของรายการข้อมูล — ใช้เมื่อต้องตัดหัวข้อที่ลูกค้าให้มาแล้ว (fallback_text ของ playbook ไม่รู้เรื่องนี้) */
export const askTemplate = (fields: readonly string[]) =>
  `รบกวนแจ้งข้อมูลตามนี้ครับ\n${fields.map((f, i) => `${i + 1}. ${f}`).join("\n")}\nส่งเรื่องให้แอดมินดูแลต่อแล้วครับ`;

/** ข้อความขอข้อมูล: LLM เกลาคำ (เนื้อหาเดิม) หรือข้อความคงที่เมื่อไม่มี fields / LLM ล้ม */
export async function composeAsk(
  pb: PlaybookDoc,
  usage: Omit<UsageContext, "path">,
  ctx: { attempts?: string[]; orderGiven?: boolean } = {},
): Promise<{ text: string; source: "llm" | "fallback" }> {
  const skipOrder = !!ctx.orderGiven && !!pb.order_field && pb.fields.includes(pb.order_field);
  const fields = skipOrder ? pb.fields.filter((f) => f !== pb.order_field) : pb.fields;
  if (skipOrder && !fields.length) return { text: pb.ack_text?.trim() || DEFAULT_ACK, source: "fallback" };
  if (fields.length) {
    try {
      const text = (await generateText({
        system: [...SYSTEM_BASE, ...(ctx.attempts?.length ? [RULE_ATTEMPTS] : []), ...(skipOrder ? [RULE_ORDER_GIVEN] : []),
          ...(pb.style_hint?.trim() ? [RULE_STYLE] : [])].join("\n"),
        usage: { ...usage, path: "handoff_ask" },
        temperature: 0.7, // สำนวนต่างกันพอ แต่ไม่หลุดคำ (0.9 เคยได้คำแปลกปน)
        prompt: `เคส: ${pb.label}\nข้อมูลที่ต้องขอ:\n${fields.map((f, i) => `${i + 1}. ${f}`).join("\n")}\nใจความปิดท้าย: ${pb.closing}`
          + `${skipOrder ? "\nลูกค้าให้เลขออเดอร์มาแล้ว" : ""}${pb.style_hint?.trim() ? `\nแนวทางน้ำเสียง/รูปแบบ: ${pb.style_hint.trim().slice(0, 500)}` : ""}${tried(ctx.attempts)}`,
      })).replace(/\|\|\|/g, "").trim();
      if (text) return { text, source: "llm" };
    } catch {
      // fall through → ข้อความคงที่ (handoff ต้องไม่ล้มเพราะ LLM)
    }
  }
  return { text: skipOrder ? askTemplate(fields) : pb.fallback_text, source: "fallback" };
}

/** เลือกคำตอบของ handoff bot — ไม่มี playbook ของ reason นี้ → ไม่มี source (ผู้เรียกคงคำตอบ v4) */
export async function composeHandoffReply(
  response: Partial<Pick<BotCallResponse, "answer" | "reason" | "handoff_reason" | "request_id" | "troubleshooting_attempts" | "order_reference">>,
  usage: Omit<UsageContext, "path" | "request_id">,
) {
  const playbook = await getPlaybook(response.handoff_reason || response.reason);
  const requestId = response.request_id || randomUUID().slice(0, 12);
  const ask = playbook
    ? await composeAsk(playbook, { ...usage, request_id: requestId }, { attempts: response.troubleshooting_attempts, orderGiven: !!response.order_reference })
    : null;
  return {
    answer: ask?.text || response.answer?.trim() || HANDOFF_DEFAULT_ANSWER,
    ...(ask ? { source: `handoff_bot_${ask.source}`, request_id: requestId } : {}),
  };
}

/**
 * จุดต่อ v4 → handoff bot (เรียกจาก dispatchChatEngine เท่านั้น): v4 ส่ง handoff_required และมี playbook
 * → แทน answer/answer_segments/source/request_id (คำตอบเดิมของ v4 เก็บที่ v4_answer); อย่างอื่นคืนเดิม
 * fail-open: playbook/LLM/DB ล้ม → คำตอบ v4 (handoff ต้องไม่ล้ม)
 */
export async function applyHandoffReply<T extends Record<string, any>>(data: T, usage: Omit<UsageContext, "path" | "request_id">, shopId?: string, reviewQueue = false): Promise<T> {
  if (data.handoff_required !== true) return data;
  try {
    if (reviewQueue && shopId && usage.platform) {
      const config = await getSystemConfig();
      const candidates = await assignmentService.listAutoAssignableAdmins({ shop_id: shopId, platform: usage.platform });
      if (candidates.length === 0) {
        const now = new Date();
        const today = bangkokDate(now);
        const snapshot = await getItimeSchedule(today, today);
        if (!snapshot || snapshot.stale) return data;
        const answer = unavailableHandoffAnswer(now, { start: config.business_hours_start, end: config.business_hours_end });
        return { ...data, answer, answer_segments: [answer], source: "handoff_bot_unavailable_draft", v4_answer: data.answer };
      }
    }
    const reply = await composeHandoffReply(data, usage);
    if (!reply.source) return data;
    return {
      ...data,
      answer: reply.answer,
      answer_segments: reply.answer.split("|||").map((s) => s.trim()).filter(Boolean),
      source: reply.source,
      request_id: reply.request_id,
      v4_answer: data.answer,
    };
  } catch {
    return data;
  }
}
