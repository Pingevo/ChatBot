// Seed handoff_playbooks — handoff bot: handoff_reason (จาก v4) → ข้อมูลที่ต้องขอลูกค้า (ขอครั้งเดียวแล้วส่งแอดมิน)
//   _id = handoff_reason · fields ไม่ว่าง → LLM เกลาคำ · fallback_text = ข้อความคงที่เมื่อ LLM ล้ม/ไม่มี fields
//   reason ที่ไม่อยู่ใน map นี้ → ใช้คำตอบ v4 เดิม
//
// รัน: npx tsx scripts/seed-handoff-playbooks.ts [reason ...]   (ไม่ระบุ = ทั้งหมด)
//
// ⚠️ SAFETY: เขียนเฉพาะ handoff_playbooks ใน chatbot db (upsert ตาม _id) — ไม่แตะ collection อื่น/ไม่เรียก API ภายนอก
import "dotenv/config";
import { MongoClient } from "mongodb";

const PHONE = "เบอร์โทรติดต่อกลับ (รูปแบบ 0XX-XXXXXXX)";
const CLOSING = "แจ้งว่าส่งเรื่องให้แอดมินดูแลต่อแล้ว";

const CASES = {
  claim: {
    label: "แจ้งปัญหาสินค้าหลังการขาย",
    fields: ["ชื่อ-นามสกุล", PHONE, "เลขออเดอร์", "อาการที่พบ", "ภาพหรือวิดีโอแสดงอาการเสียหาย"],
    closing: CLOSING,
    reasons: [
      "warranty_claim_in_period", "warranty_claim_expired", "warranty_terms_unverified",
      "warranty_delivery_date_unverified", "warranty_claim_order_not_found",
      "repair_requested", "product_reference_missing", "unresolved_issue",
    ],
  },
  spare_part: {
    label: "สอบถามอะไหล่",
    fields: ["ชื่อ-นามสกุล", PHONE, "เลขออเดอร์ (พิมพ์เป็นข้อความ)", "รุ่นสินค้า", "อะไหล่ที่มีปัญหา", "รูปอะไหล่ที่พบปัญหา"],
    closing: "แจ้งว่าแอดมินจะนำข้อมูลไปแจ้งศูนย์บริการให้",
    reasons: ["spare_part_not_listed"],
  },
} as const;

const TAX_INVOICE_TEXT = [
  "สวัสดีครับ ทางเราขออนุญาตแจ้งขั้นตอนการออกใบกำกับภาษีของทางร้านดังนี้",
  "1.สั่งซื้อสินค้าและตรวจสอบ กดรับสินค้าเรียบร้อยแล้ว",
  "2.แจ้งขอรับลิงก์สำหรับกรอกข้อมูลเพื่อจัดทำเอกสาร กับแอดมินทางช่องของแชทร้านค้า",
  "3.เพื่อให้การดำเนินงานจัดทำเอกสารใบกำกับภาษีเป็นไปตามข้อมูลที่ถูกต้อง ลูกค้าจะต้องเป็นผู้กรอกข้อมูลด้วยตัวเอง ทางร้านจะไม่สามารถแก้ไขข้อมูลได้ โปรดตรวจสอบข้อมูลก่อนกดยืนยันในลิงก์",
  "4.เจ้าหน้าที่จะตรวจสอบข้อมูล จัดทำเอกสารและจัดส่งออกภายใน 30 วันทำการ ทางร้านสามารถจัดทำใบกำกับภาษีในรูปแบบเอกสารเท่านั้น ไม่สามารถออกรูปแบบ E-Tax Invoice ได้",
  "5.การจัดส่งเอกสาร ทางร้านจัดส่งเอกสารแบบติดสแตมป์จัดส่งถึงปลายทางไม่เกิน 15 วัน หากลูกค้าไม่ได้เอกสารภายในระยะเวลาที่กำหนดสามารถติดต่อแจ้งทางร้านได้",
].join("\n\n");

// ข้อความคงที่ (ห้ามให้ LLM เกลา — ตัวเลข/เงื่อนไขต้องตรงตามร้าน); ||| = แยกเป็น 2 บับเบิลตรวจ/ส่ง
const FIXED = [
  {
    text: "ขออภัยครับ เกิดปัญหาเล็กน้อย เดี๋ยวติดต่อแอดมินให้ดูแลต่อครับ",
    reasons: ["llm_unavailable", "llm_rate_limited", "llm_config_unavailable", "key_store_unavailable", "llm_key_missing"],
  },
  { text: "รับทราบครับ จะติดต่อประสานงานกับแอดมินให้โดยทันทีครับ", reasons: ["customer_requested_agent"] },
  {
    label: "แจ้งขั้นตอนใบกำกับภาษี",
    text: `${TAX_INVOICE_TEXT}|||หากมีข้อสงสัยหรือติดขัดประการใด สามารถสอบถามเจ้าหน้าที่ได้หลังจากข้อความนี้ครับ เดี๋ยวส่งเรื่องให้แอดมินดูแลต่อให้นะครับ`,
    reasons: ["tax_invoice_requested"],
  },
] as const;

const fixedAsk = (c: { fields: readonly string[] }) =>
  `รบกวนแจ้งข้อมูลตามนี้ครับ\n${c.fields.map((f, i) => `${i + 1}. ${f}`).join("\n")}\nส่งเรื่องให้แอดมินดูแลต่อแล้วครับ`;

const docs = [
  ...Object.entries(CASES).flatMap(([, c]) => c.reasons.map((reason) => ({
    _id: reason, label: c.label, fields: [...c.fields], closing: c.closing,
    fallback_text: fixedAsk(c),
  }))),
  ...FIXED.flatMap((f) => f.reasons.map((reason) => ({
    _id: reason, label: "label" in f ? f.label : "แจ้งส่งต่อแอดมิน", fields: [] as string[], closing: "", fallback_text: f.text,
  }))),
];

async function main() {
  // ระบุ reason เป็น argument = upsert เฉพาะตัวนั้น (ไม่ทับ playbook อื่นที่อาจแก้ใน Mongo แล้ว)
  const only = process.argv.slice(2);
  const todo = only.length ? docs.filter((d) => only.includes(d._id)) : docs;
  if (only.length && todo.length !== only.length) throw new Error(`unknown reason in: ${only.join(", ")}`);
  const client = new MongoClient(process.env.ADMIN_MONGO_URI!);
  await client.connect();
  const coll = client.db(process.env.ADMIN_MONGO_DB || "chatbot").collection("handoff_playbooks");
  for (const d of todo) {
    const { _id, ...rest } = d;
    await coll.updateOne({ _id: _id as never }, { $set: { ...rest, enabled: true, updated_at: new Date() } }, { upsert: true });
  }
  console.log(`upserted ${todo.length} playbooks: ${todo.map((d) => d._id).join(", ")}`);
  await client.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
