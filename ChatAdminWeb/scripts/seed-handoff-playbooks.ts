// Seed handoff_playbooks — handoff bot: handoff_reason (จาก v4) → ข้อมูลที่ต้องขอลูกค้า (ขอครั้งเดียวแล้วส่งแอดมิน)
//   _id = handoff_reason · fields ไม่ว่าง → LLM เกลาคำ · fallback_text = ข้อความคงที่เมื่อ LLM ล้ม/ไม่มี fields
//   reason ที่ไม่อยู่ใน map นี้ → ใช้คำตอบ v4 เดิม
//
// รัน: npx tsx scripts/seed-handoff-playbooks.ts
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
  tax_invoice: {
    label: "ขอใบกำกับภาษี",
    fields: ["เลขออเดอร์ที่ต้องการขอใบกำกับภาษี"],
    closing: "แจ้งว่าจะให้แอดมินติดต่อเรื่องใบกำกับภาษี (ห้ามแจ้งเงื่อนไข ระยะเวลา หรือลิงก์ใดๆ)",
    reasons: ["tax_invoice_requested"],
  },
} as const;

const FIXED = [
  {
    text: "ขออภัยครับ เกิดปัญหาเล็กน้อย เดี๋ยวติดต่อแอดมินให้ดูแลต่อครับ",
    reasons: ["llm_unavailable", "llm_rate_limited", "llm_config_unavailable", "key_store_unavailable", "llm_key_missing"],
  },
  { text: "รับทราบครับ จะติดต่อประสานงานกับแอดมินให้โดยทันทีครับ", reasons: ["customer_requested_agent"] },
] as const;

const fixedAsk = (c: { fields: readonly string[] }) =>
  `รบกวนแจ้งข้อมูลตามนี้ครับ\n${c.fields.map((f, i) => `${i + 1}. ${f}`).join("\n")}\nส่งเรื่องให้แอดมินดูแลต่อแล้วครับ`;

const docs = [
  ...Object.entries(CASES).flatMap(([, c]) => c.reasons.map((reason) => ({
    _id: reason, label: c.label, fields: [...c.fields], closing: c.closing,
    fallback_text: c === CASES.tax_invoice
      ? "รบกวนแจ้งเลขออเดอร์ที่ต้องการขอใบกำกับภาษีครับ เดี๋ยวติดต่อแอดมินให้ดูแลเรื่องใบกำกับภาษีต่อครับ"
      : fixedAsk(c),
  }))),
  ...FIXED.flatMap((f) => f.reasons.map((reason) => ({
    _id: reason, label: "แจ้งส่งต่อแอดมิน", fields: [] as string[], closing: "", fallback_text: f.text,
  }))),
];

async function main() {
  const client = new MongoClient(process.env.ADMIN_MONGO_URI!);
  await client.connect();
  const coll = client.db(process.env.ADMIN_MONGO_DB || "chatbot").collection("handoff_playbooks");
  for (const d of docs) {
    const { _id, ...rest } = d;
    await coll.updateOne({ _id: _id as never }, { $set: { ...rest, enabled: true, updated_at: new Date() } }, { upsert: true });
  }
  console.log(`upserted ${docs.length} playbooks: ${docs.map((d) => d._id).join(", ")}`);
  await client.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
