// test-handoff-bot.ts — handoffBotService: v4 flag handoff → ข้อความขอข้อมูลตาม playbook (fake mongo + fake LLM; ไม่เรียก provider จริง)
// รัน: node --import tsx scripts/test-handoff-bot.ts
import { register } from "node:module";
register(new URL("./test-botworker-review-hooks.mjs", import.meta.url));

type Mocks = typeof import("./test-botworker-review-mocks.mjs");
type Svc = typeof import("../src/backend/service/handoffBotService");
let mocks: Mocks, svc: Svc;

const results: { name: string; ok: boolean }[] = [];
function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }
async function test(name: string, fn: () => Promise<void>) {
  mocks.resetState();
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (e: any) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n     ${e?.message || e}`); }
}

const FIELDS = ["ชื่อ-นามสกุล", "เบอร์โทรติดต่อกลับ (รูปแบบ 0XX-XXXXXXX)", "เลขออเดอร์", "อาการที่พบ", "ภาพหรือวิดีโอแสดงอาการเสียหาย"];
const seed = (reason: string, over: Record<string, unknown> = {}) => mocks.fakeColl("handoff_playbooks").push({
  _id: reason, enabled: true, label: "แจ้งปัญหาสินค้าหลังการขาย", fields: FIELDS, closing: "แจ้งว่าส่งเรื่องให้แอดมินดูแลต่อแล้ว",
  fallback_text: "ข้อความคงที่", order_field: "เลขออเดอร์", ...over,
});
const flagged = (reason: string, extra: Record<string, unknown> = {}): Record<string, any> =>
  ({ answer: "คำตอบ v4", handoff_required: true, handoff_reason: reason, reason, ...extra });
const U = { shop: "TestShop", conv_id: "c1", platform: "shopee" };
const prompt = () => (mocks.state.llmCalls as any[])[0].prompt as string;

async function main() {
  process.env.ADMIN_JWT_SECRET = "test-only-secret-for-handoff-bot";
  process.env.CHATBOT_INTERNAL_SECRET = "test-only-internal-secret-for-handoff-bot";
  mocks = await import("./test-botworker-review-mocks.mjs");
  svc = await import("../src/backend/service/handoffBotService");

  await test("S-1 outside-hours draft classification follows 09:00–18:00 regardless of upcoming OT", async () => {
    const outsideMorning = svc.unavailableHandoffAnswer(new Date("2026-12-02T01:59:00Z"));
    const businessHours = svc.unavailableHandoffAnswer(new Date("2026-12-02T02:00:00Z"));
    const outsideEvening = svc.unavailableHandoffAnswer(new Date("2026-12-02T11:00:00Z"));
    const customHours = (svc.unavailableHandoffAnswer as unknown as (now: Date, hours: { start: string; end: string }) => string)(
      new Date("2026-12-02T01:30:00Z"), { start: "08:00", end: "19:00" });
    assert(outsideMorning.includes("นอกเวลาทำการ") && outsideMorning.includes("09:00–18:00"), "08:59 Bangkok should use out-of-hours wording");
    assert(businessHours.includes("ยังไม่มีเจ้าหน้าที่พร้อมรับแชท"), "09:00 Bangkok should use no-staff wording");
    assert(outsideEvening.includes("นอกเวลาทำการ") && outsideEvening.includes("09:00–18:00"), "18:00 Bangkok should use out-of-hours wording even with OT on the schedule");
    assert(customHours.includes("ยังไม่มีเจ้าหน้าที่พร้อมรับแชท") && !customHours.includes("นอกเวลาทำการ"), "configured business hours should control no-staff wording");
  });

  await test("C1 playbook + LLM: answer/segments/source/request_id replaced, v4 answer kept, all fields + usage ctx sent", async () => {
    seed("warranty_claim_requested");
    const out = await svc.applyHandoffReply(flagged("warranty_claim_requested", { request_id: "rid1" }), U);
    assert(out.answer === "รบกวนแจ้งข้อมูลให้ครบนะครับ แล้วจะส่งเรื่องให้แอดมินดูแลต่อครับ" && out.source === "handoff_bot_llm", "answer/source not replaced");
    assert(out.request_id === "rid1" && out.v4_answer === "คำตอบ v4" && JSON.stringify(out.answer_segments) === JSON.stringify([out.answer]), "request_id/v4_answer/segments wrong");
    assert(FIELDS.every((f) => prompt().includes(f)) && prompt().includes("แจ้งปัญหาสินค้าหลังการขาย"), "fields/label missing from prompt");
    const u = (mocks.state.llmCalls as any[])[0].usage;
    assert(u.path === "handoff_ask" && u.shop === "TestShop" && u.conv_id === "c1" && u.platform === "shopee" && u.request_id === "rid1", "ai_usage ctx wrong");
  });

  await test("C2 LLM failure → fixed fallback_text (still replaced, source fallback)", async () => {
    seed("repair_requested");
    mocks.state.llmFail = true;
    const out = await svc.applyHandoffReply(flagged("repair_requested"), U);
    assert(out.answer === "ข้อความคงที่" && out.source === "handoff_bot_fallback", "fallback not used");
  });

  await test("C3 playbook without fields → fixed text, no LLM, `|||` becomes separate segments (tax invoice)", async () => {
    seed("tax_invoice_requested", { fields: [], fallback_text: "ขั้นตอน 1-5\n\nภายใน 30 วันทำการ|||เดี๋ยวส่งแอดมิน" });
    const out = await svc.applyHandoffReply(flagged("tax_invoice_requested"), U);
    assert(mocks.state.llmCalls.length === 0 && out.source === "handoff_bot_fallback", "fixed playbook called LLM");
    assert(JSON.stringify(out.answer_segments) === JSON.stringify(["ขั้นตอน 1-5\n\nภายใน 30 วันทำการ", "เดี๋ยวส่งแอดมิน"]), "not split into two segments");
  });

  await test("C4 no / disabled playbook, or not a handoff → data returned untouched (same object), no LLM", async () => {
    seed("tax_invoice_requested", { enabled: false });
    for (const d of [flagged("insufficient_shop_evidence"), flagged("tax_invoice_requested"), { answer: "ตอบปกติ", handoff_required: false, handoff_reason: "warranty_claim_requested" }]) {
      assert(await svc.applyHandoffReply(d, U) === d, "data was modified");
    }
    assert(mocks.state.llmCalls.length === 0, "LLM called without an enabled playbook");
  });

  await test("C5 attempts from v4 go into the prompt (capped), absent attempts add no block", async () => {
    seed("unresolved_issue");
    await svc.applyHandoffReply(flagged("unresolved_issue", { troubleshooting_attempts: ["รีสตาร์ต", "ชาร์จสายเดิม", "x".repeat(300)] }), U);
    assert(prompt().includes("- รีสตาร์ต") && prompt().includes("- ชาร์จสายเดิม") && !prompt().includes("x".repeat(201)), "attempts missing or not capped at 200 chars");
    mocks.state.llmCalls.length = 0;
    await svc.applyHandoffReply(flagged("unresolved_issue"), U);
    assert(!prompt().includes("วิธีที่ลูกค้าลองแล้ว"), "empty attempts leaked a block");
  });

  await test("C6 order_reference: order field dropped from prompt, 'already given' stated; without it the field is asked", async () => {
    seed("warranty_claim_requested");
    await svc.applyHandoffReply(flagged("warranty_claim_requested", { order_reference: "261202ABC" }), U);
    const sysWith = (mocks.state.llmCalls as any[])[0].system as string;
    assert(!prompt().includes("เลขออเดอร์\n") && !/\d\. เลขออเดอร์/.test(prompt()) && prompt().includes("ลูกค้าให้เลขออเดอร์มาแล้ว") && prompt().includes("อาการที่พบ"), "order field not dropped / note missing");
    mocks.state.llmCalls.length = 0;
    await svc.applyHandoffReply(flagged("warranty_claim_requested"), U);
    assert(/\d\. เลขออเดอร์/.test(prompt()) && !prompt().includes("ลูกค้าให้เลขออเดอร์มาแล้ว"), "order field missing when not provided");
    const sys = (mocks.state.llmCalls as any[])[0].system as string;
    assert(!sys.includes("ลูกค้าให้เลขออเดอร์มาแล้ว") && !sys.includes("ลูกค้าลองวิธีแก้แล้ว"), "conditional rules present in the system prompt when not applicable (primes the model to thank for data never given)");
    assert(sysWith.includes("ลูกค้าให้เลขออเดอร์มาแล้ว"), "order rule missing when order_reference is given");
  });

  await test("C7 order_reference + LLM failure → template of the remaining fields (not the full fallback)", async () => {
    seed("warranty_claim_requested", { fallback_text: "FULL FALLBACK" });
    mocks.state.llmFail = true;
    const out = await svc.applyHandoffReply(flagged("warranty_claim_requested", { order_reference: "261202ABC" }), U);
    assert(out.answer === svc.askTemplate(FIELDS.filter((f) => f !== "เลขออเดอร์")) && !out.answer.includes("เลขออเดอร์"), `got: ${out.answer}`);
  });

  await test("C8 order_reference covers every requested field → ack_text, no LLM (severe damage)", async () => {
    seed("severe_product_damage", { fields: ["เลขออเดอร์"], ack_text: "รับทราบเหตุแล้ว ส่งแอดมินด่วนครับ", fallback_text: "ขอเลขออเดอร์ด่วนครับ" });
    const given = await svc.applyHandoffReply(flagged("severe_product_damage", { order_reference: "261202ABC" }), U);
    assert(given.answer === "รับทราบเหตุแล้ว ส่งแอดมินด่วนครับ" && mocks.state.llmCalls.length === 0, "ack_text not used");
    mocks.state.llmFail = true;
    const missing = await svc.applyHandoffReply(flagged("severe_product_damage"), U);
    assert(missing.answer === "ขอเลขออเดอร์ด่วนครับ", "order must be asked when not provided");
  });

  await test("C9 style_hint reaches the prompt (capped at 500 chars)", async () => {
    seed("warranty_claim_requested", { style_hint: "สั้น กระชับ เป็นกันเอง" + "ก".repeat(600) });
    await svc.applyHandoffReply(flagged("warranty_claim_requested"), U);
    const line = prompt().split("\n").find((l) => l.startsWith("แนวทางน้ำเสียง/รูปแบบ:")) || "";
    assert(line.includes("สั้น กระชับ เป็นกันเอง") && line.length <= "แนวทางน้ำเสียง/รูปแบบ: ".length + 500, "style_hint missing or not capped");
  });

  await test("C10 fail-open: playbook lookup throws → v4 data returned untouched", async () => {
    seed("warranty_claim_requested");
    (mocks.state as any).findOneHook = () => { throw new Error("mongo down"); };
    try {
      const d = flagged("warranty_claim_requested");
      assert(await svc.applyHandoffReply(d, U) === d, "handoff was altered/failed when Mongo threw");
    } finally { (mocks.state as any).findOneHook = null; }
  });

  // ── Case Playbook API (หน้า KB) ──
  await test("S0 schedule pool respects manual close until its expiry, then restores schedule eligibility", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    const oldFetch = globalThis.fetch;
    const oldDate = globalThis.Date;
    const fixedNow = oldDate.parse("2026-12-02T10:00:00+07:00");
    mocks.state.config.itime_schedule_enabled = true;
    process.env.ITIME_SCHEDULE_TOKEN = "test-only";
    try {
      globalThis.Date = new Proxy(oldDate, {
        construct(target, args, newTarget) { return Reflect.construct(target, args.length ? args : [fixedNow], newTarget); },
        get(target, property, receiver) { return property === "now" ? () => fixedNow : Reflect.get(target, property, receiver); },
      });
      const now = Math.floor(Date.now() / 1000);
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, date_from: date, date_to: date, generated_at: date, count: 1,
        users: [{ user_id: "u1", emp_id: "E1", email: "admin@itsr.co.th", name: "Admin", nickname: "A", department: "Customer Service", days: [{ date, status: "work", shift: null, break: null, leave: null, check_in: null, check_out: null,
          working: [{ from: date, to: date, from_unix: now - 3600, to_unix: now + 3600, kind: "shift" }] }] }] }))) as typeof fetch;
      const admin = { admin_id: "a1", email: " ADMIN@ITSR.CO.TH ", name: "Admin", username: "admin", role: "admin", active: true, is_active_agent: true, is_accepting_chats: true, created_at: new Date() };
      mocks.fakeColl("admins").push(admin);
      mocks.fakeColl("sessions").push({ admin_id: admin.admin_id, expires_at: new Date(Date.now() + 60_000) });
      const assignment = await import("../src/backend/service/assignmentService");
      assert((await assignment.previewHandoffCandidates({ shop_id: "shop_1", platform: "shopee" })).length === 1, "working admin was not eligible");
      admin.is_accepting_chats = false;
      assert((await assignment.previewHandoffCandidates({ shop_id: "shop_1", platform: "shopee" })).length === 1, "legacy manual state blocked calendar auto mode");
      (admin as any).manual_chat_until = new Date(Date.now() + 1800000);
      assert((await assignment.previewHandoffCandidates({ shop_id: "shop_1", platform: "shopee" })).length === 0, "manual close did not win");
      (admin as any).manual_chat_until = new Date(Date.now() - 1000);
      assert((await assignment.previewHandoffCandidates({ shop_id: "shop_1", platform: "shopee" })).length === 1, "next shift did not restore auto eligibility");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
      globalThis.fetch = oldFetch;
      globalThis.Date = oldDate;
    }
  });

  await test("S1 no eligible admin creates a review draft and never sends", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    const oldFetch = globalThis.fetch;
    mocks.state.config.itime_schedule_enabled = true;
    process.env.ITIME_SCHEDULE_TOKEN = "test-only";
    globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, date_from: "2026-12-02", date_to: "2026-12-02", generated_at: "2026-12-02T12:00:00+07:00", count: 0, users: [] }))) as typeof fetch;
    try {
      const out = await svc.applyHandoffReply(flagged("warranty_claim_requested"), U, "shop_1", true);
      assert(out.source === "handoff_bot_unavailable_draft" && out.handoff_required === true, "unavailable draft missing");
      assert(out.answer.includes("ระบบรับเรื่องไว้แล้ว") && mocks.state.llmCalls.length === 0, "draft text or LLM calls wrong");
      assert(mocks.fakeColl("shadow_replies").length === 0, "draft owner sent or stored outside review flow");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
      globalThis.fetch = oldFetch;
    }
  });

  await test("S2 unavailable iTime does not claim no admin is working", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    mocks.state.config.itime_schedule_enabled = true;
    delete process.env.ITIME_SCHEDULE_TOKEN;
    try {
      const input = flagged("unknown_reason");
      const out = await svc.applyHandoffReply(input, U, "shop_1", true);
      assert(out === input && out.source !== "handoff_bot_unavailable_draft", "outage produced a false unavailable notice");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
    }
  });

  await test("S3 iTime outage falls back to manual accept flag (does not cut anyone)", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    mocks.state.config.itime_schedule_enabled = true;
    delete process.env.ITIME_SCHEDULE_TOKEN; // getItimeSchedule → null ทันที ไม่มี cache ช่วย
    try {
      const assignment = await import("../src/backend/service/assignmentService");
      mocks.fakeColl("admins").push(
        { admin_id: "on", email: "on@itsr.co.th", name: "On", role: "admin", active: true, is_active_agent: true, is_accepting_chats: true, created_at: new Date() },
        { admin_id: "off", email: "off@itsr.co.th", name: "Off", role: "admin", active: true, is_active_agent: true, is_accepting_chats: false, created_at: new Date() },
        { admin_id: "expired-pause", email: "expired@itsr.co.th", name: "Expired", role: "admin", active: true, is_active_agent: true, is_accepting_chats: false, manual_chat_until: new Date(Date.now() - 1000), created_at: new Date() });
      for (const admin_id of ["on", "off", "expired-pause"]) {
        mocks.fakeColl("sessions").push({ admin_id, expires_at: new Date(Date.now() + 60_000) });
      }
      assert((await assignment.previewHandoffCandidates({ shop_id: "shop_1", platform: "shopee" })).map((c) => c.admin_id).join() === "on,expired-pause", "outage fallback did not restore an expired pause");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
    }
  });

  await test("S4 admin can pause while iTime is unavailable; pause expires at next Bangkok midnight", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    const oldJwtSecret = process.env.ADMIN_JWT_SECRET;
    const oldChatbotSecret = process.env.CHATBOT_INTERNAL_SECRET;
    delete process.env.ITIME_SCHEDULE_TOKEN;
    process.env.ADMIN_JWT_SECRET = "test-only-not-a-real-secret";
    process.env.CHATBOT_INTERNAL_SECRET = "test-only-not-a-real-secret";
    mocks.state.config.itime_schedule_enabled = true;
    const admin = { admin_id: "t_admin", email: "admin@itsr.co.th", username: "admin", name: "Admin", role: "admin", active: true, is_accepting_chats: true, created_at: new Date() };
    mocks.fakeColl("admins").push(admin);
    try {
      const { bangkokNextMidnight } = await import("../src/backend/service/itimeScheduleService");
      const expectedExpiry = bangkokNextMidnight(new Date()).getTime();
      const route = await import("../src/app/api/profile/accepting-chats/route");
      const response = await route.PATCH(new Request("http://localhost/api/profile/accepting-chats", {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ is_accepting_chats: false }),
      }) as any);
      assert(response.status === 200, `pause returned HTTP ${response.status} while iTime is unavailable`);
      assert(admin.is_accepting_chats === false, "manual pause was not stored");
      assert(new Date((admin as any).manual_chat_until).getTime() === expectedExpiry, "manual pause must expire at next Bangkok midnight");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
      if (oldJwtSecret === undefined) delete process.env.ADMIN_JWT_SECRET; else process.env.ADMIN_JWT_SECRET = oldJwtSecret;
      if (oldChatbotSecret === undefined) delete process.env.CHATBOT_INTERNAL_SECRET; else process.env.CHATBOT_INTERNAL_SECRET = oldChatbotSecret;
    }
  });

  await test("S5 Calendar API joins iTime username to the local admin id before personal email", async () => {
    const oldToken = process.env.ITIME_SCHEDULE_TOKEN;
    const oldFetch = globalThis.fetch;
    process.env.ITIME_SCHEDULE_TOKEN = "test-only";
    mocks.fakeColl("admins").push({ admin_id: "company-admin", email: "corp@itsr.co.th", username: "Admin", role: "admin", active: true, is_accepting_chats: true, created_at: new Date() });
    globalThis.fetch = (async () => new Response(JSON.stringify({ success: true, date_from: "2026-12-01", date_to: "2026-12-31", generated_at: "2026-12-02T12:00:00+07:00", count: 1,
      users: [{ user_id: "itime-1", emp_id: "E1", username: "corp@itsr.co.th", email: "personal@gmail.com", name: "Calendar Admin", nickname: "Admin", days: [] }] }))) as typeof fetch;
    try {
      const route = await import("../src/app/api/team/schedule/route");
      const response = await route.GET(new Request("http://localhost/api/team/schedule?month=2026-12") as any);
      const body = await response.json();
      assert(response.status === 200 && body.users[0].chat_admin_id === "company-admin", "Calendar response did not attach the matching local admin id");
    } finally {
      if (oldToken === undefined) delete process.env.ITIME_SCHEDULE_TOKEN; else process.env.ITIME_SCHEDULE_TOKEN = oldToken;
      globalThis.fetch = oldFetch;
    }
  });

  // ── Case Playbook API (หน้า KB) ──
  const route = await import("../src/app/api/handoff-playbooks/route");
  const put = (body: unknown) => route.PUT({ json: async () => body, headers: { get: () => null } } as any);
  const body = { id: "warranty_claim_requested", enabled: true, label: "เคลม", fields: ["ชื่อ", "เลขออเดอร์", " "], closing: "ส่งแอดมิน",
    fallback_text: "ข้อความคงที่", order_field: "เลขออเดอร์", ack_text: "ได้รับแล้ว", style_hint: "สั้น" };

  await test("R1 PUT creates a playbook (trimmed fields, audit log, updated_by) and GET lists it", async () => {
    const r = await put(body);
    assert(r.status === 200 && (await r.json()).created === true, `create -> ${r.status}`);
    const doc = mocks.fakeColl("handoff_playbooks")[0] as any;
    assert(doc._id === "warranty_claim_requested" && JSON.stringify(doc.fields) === JSON.stringify(["ชื่อ", "เลขออเดอร์"]) && doc.updated_by === "t_admin" && doc.order_field === "เลขออเดอร์", "stored doc wrong");
    assert(mocks.fakeColl("admin_logs").some((l: any) => l.action_type === "kb.create" && l.metadata?.corpus === "handoff_playbook"), "audit log missing");
    const list = await (await route.GET({ headers: { get: () => null } } as any)).json();
    assert(list.playbooks.length === 1 && list.playbooks[0].id === "warranty_claim_requested" && !("_id" in list.playbooks[0]), "GET shape wrong");
  });

  await test("R2 PUT on an existing id updates (kb.update) and the new doc is what the bot reads", async () => {
    await put(body);
    const r = await put({ ...body, enabled: false, fallback_text: "ข้อความใหม่" });
    assert((await r.json()).created === false && mocks.fakeColl("handoff_playbooks").length === 1, "should update in place");
    assert(mocks.fakeColl("admin_logs").some((l: any) => l.action_type === "kb.update"), "kb.update audit missing");
    assert(await svc.getPlaybook("warranty_claim_requested") === null, "disabled playbook still served to the bot");
    await put({ ...body, enabled: true, fallback_text: "ข้อความใหม่" });
    assert((await svc.getPlaybook("warranty_claim_requested"))?.fallback_text === "ข้อความใหม่", "edit not visible to the bot");
  });

  await test("R3 PUT validation: bad id / empty text / order_field not in fields → 422, nothing written", async () => {
    for (const bad of [{ ...body, id: "Bad Id!" }, { ...body, fallback_text: "  " }, { ...body, order_field: "ไม่มีในรายการ" }]) {
      assert((await put(bad)).status === 422, "invalid body accepted");
    }
    assert(mocks.fakeColl("handoff_playbooks").length === 0, "invalid playbook was written");
  });

  await test("R4 PUT without edit permission → 403, nothing written", async () => {
    mocks.state.pageEditAllowed = false;
    assert((await put(body)).status === 403 && mocks.fakeColl("handoff_playbooks").length === 0, "forbidden user wrote a playbook");
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main();
