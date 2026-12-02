// Seed handoff_playbooks — handoff bot: handoff_reason (จาก v4) → ข้อมูลที่ต้องขอลูกค้า (ขอครั้งเดียวแล้วส่งแอดมิน)
//   _id = handoff_reason · fields ไม่ว่าง → LLM เกลาคำ · fallback_text = ข้อความคงที่เมื่อ LLM ล้ม/ไม่มี fields
//   order_field = หัวข้อเลขออเดอร์ (v4 แนบ order_reference แล้วไม่ขอซ้ำ) · ack_text = ตอบเมื่อได้ข้อมูลครบแล้ว
//   reason ที่ไม่อยู่ใน map นี้ → ใช้คำตอบ v4 เดิม (แก้/เพิ่มได้ที่หน้า KB › Case Playbook)
//
// รัน: npx tsx scripts/seed-handoff-playbooks.ts [--overwrite] [reason ...]
//   ค่าเริ่มต้น = เพิ่มเฉพาะ playbook ที่ยังไม่มี (ไม่ทับที่แก้ในหน้า KB แล้ว); --overwrite = เขียนทับตัวที่ระบุ/ทั้งหมด
//
// ⚠️ SAFETY: เขียนเฉพาะ handoff_playbooks ใน chatbot db — ไม่แตะ collection อื่น/ไม่เรียก API ภายนอก
import "dotenv/config";
import { MongoClient } from "mongodb";

const PHONE = "เบอร์โทรติดต่อกลับ (รูปแบบ 0XX-XXXXXXX)";
const ORDER = "เลขออเดอร์";
const CLOSING = "แจ้งว่าส่งเรื่องให้แอดมินดูแลต่อแล้ว";
const ACK = "ได้รับเลขออเดอร์แล้วครับ เดี๋ยวส่งเรื่องให้แอดมินตรวจสอบและดูแลต่อให้นะครับ";

const CASES = {
  claim: {
    label: "แจ้งปัญหาสินค้าหลังการขาย",
    fields: ["ชื่อ-นามสกุล", PHONE, ORDER, "อาการที่พบ", "ภาพหรือวิดีโอแสดงอาการเสียหาย"],
    closing: CLOSING,
    order_field: ORDER,
    ack_text: ACK,
    reasons: [
      "warranty_claim_requested", "product_damage_reported", "repair_requested", "product_reference_missing", "unresolved_issue",
      // ผลตรวจประกันรุ่นเก่า (ยังพบในประวัติ)
      "warranty_claim_in_period", "warranty_claim_expired", "warranty_terms_unverified",
      "warranty_delivery_date_unverified", "warranty_claim_order_not_found",
    ],
  },
  severe: {
    label: "แจ้งเหตุสินค้าอันตราย (ช็อต ควัน ไฟไหม้ ระเบิด)",
    fields: [ORDER],
    closing: "แจ้งว่าส่งเรื่องให้แอดมินดูแลโดยด่วน",
    order_field: ORDER,
    ack_text: "รับทราบเหตุแล้วครับ ได้รับเลขออเดอร์แล้ว ส่งเรื่องให้แอดมินดูแลโดยด่วนที่สุดครับ",
    reasons: ["severe_product_damage"],
  },
  spare_part: {
    label: "สอบถามอะไหล่",
    fields: ["ชื่อ-นามสกุล", PHONE, `${ORDER} (พิมพ์เป็นข้อความ)`, "รุ่นสินค้า", "อะไหล่ที่มีปัญหา", "รูปอะไหล่ที่พบปัญหา"],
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

// ข้อความคงที่ (ไม่ผ่าน LLM — ตัวเลข/เงื่อนไขต้องตรงตามร้าน); ||| = แยกเป็น 2 บับเบิลตรวจ/ส่ง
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
  ...Object.values(CASES).flatMap((c) => c.reasons.map((reason) => ({
    _id: reason as string, label: c.label as string, fields: [...c.fields] as string[], closing: c.closing as string,
    fallback_text: fixedAsk(c),
    ...("order_field" in c ? { order_field: c.order_field as string, ack_text: c.ack_text as string } : {}),
  }))),
  ...FIXED.flatMap((f) => f.reasons.map((reason) => ({
    _id: reason as string, label: ("label" in f ? f.label : "แจ้งส่งต่อแอดมิน") as string, fields: [] as string[], closing: "", fallback_text: f.text as string,
  }))),
];

async function main() {
  const args = process.argv.slice(2);
  const overwrite = args.includes("--overwrite");
  const only = args.filter((a) => !a.startsWith("--"));
  const todo = only.length ? docs.filter((d) => only.includes(d._id)) : docs;
  if (only.length && todo.length !== only.length) throw new Error(`unknown reason in: ${only.join(", ")}`);
  const client = new MongoClient(process.env.ADMIN_MONGO_URI!);
  await client.connect();
  const coll = client.db(process.env.ADMIN_MONGO_DB || "chatbot").collection("handoff_playbooks");
  let written = 0;
  for (const d of todo) {
    const { _id, ...rest } = d;
    const doc = { ...rest, enabled: true, updated_at: new Date() };
    const res = overwrite
      ? await coll.updateOne({ _id: _id as never }, { $set: doc }, { upsert: true })
      : await coll.updateOne({ _id: _id as never }, { $setOnInsert: doc }, { upsert: true });
    if (overwrite || res.upsertedCount) written++;
  }
  console.log(`${overwrite ? "overwrote/upserted" : "inserted (missing only)"} ${written}/${todo.length}: ${todo.map((d) => d._id).join(", ")}`);
  await client.close();
}

main().catch((e) => { console.error(e); process.exit(1); });
