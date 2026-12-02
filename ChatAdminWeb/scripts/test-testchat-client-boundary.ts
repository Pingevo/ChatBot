// test-testchat-client-boundary.ts — Phase 10B Test Chat failure-boundary contracts
//
// รัน: npx tsx scripts/test-testchat-client-boundary.ts
//
// ขับ REAL TestChatClient ผ่าน loader-hook stubs (react/jsx-runtime/ui/services
//   เท่านั้นที่ถูกแทน) — send/dispatchAndRender/historyRef/persistence ทำงานจริง
//   บน stubbed fetch; JSX output เป็น object tree (ไม่ mount DOM)
//
// ตรึง contracts ของ send flow และการจำลอง context ลูกค้า:
//   A. send โดยไม่เลือก session → reject ก่อน mutation ใดๆ + toast ไทย
//   B. non-2xx dispatch → render detail/error จริง ไม่ใช่ "(ไม่มีคำตอบ)"
//   C. failed direct turn ต้องไม่เข้า historyRef/session persist
//   D. retry หลัง 500 ไม่ทำคำถามซ้ำใน history
//   E. terminal dispatch persist user+model ครั้งเดียว
//   F. order_sn ถูกส่งพร้อมคำถามที่ลูกค้าพิมพ์
//   G. ส่งการ์ดจาก catalog แล้วเห็น user card และ bot answer
//
// A-E ล็อก regression behavior; F-G ล็อก Test Chat simulation ที่เพิ่มเข้ามา

import { register } from "node:module";
register(new URL("./test-testchat-client-hooks.mjs", import.meta.url));

// DOM globals เฉพาะที่ send path แตะ (text-only → window เท่านั้น)
(globalThis as any).window = { location: { origin: "http://test.local" } };

// ─── fetch stub ─────────────────────────────────────────────────────────
type FetchCall = { url: string; method: string; body: any };
const fetchLog: FetchCall[] = [];
type Res = { status: number; body: any };
let dispatchResponder: Res = { status: 200, body: { status: "bot_answered", answer: "ok" } };
let sessionMessages: any[] = [];
let visibleSessions = [{ id: "sess_1", shop: "SuperITMall", title: "canary", message_count: 0 }];
const sessionDocs: Record<string, any> = {};
let productLookupGate: Promise<void> | null = null;

(globalThis as any).fetch = async (url: string, init?: any): Promise<any> => {
  const u = String(url);
  const body = init?.body ? JSON.parse(init.body) : null;
  fetchLog.push({ url: u, method: init?.method || "GET", body });

  let r: Res;
  if (u.endsWith("/api/test-chat/dispatch")) {
    r = dispatchResponder;
  } else if (u.includes("/test-chat/sessions?")) {
    r = { status: 200, body: { sessions: visibleSessions } };
  } else if (/\/test-chat\/sessions\/[^/]+$/.test(u)) {
    const sessionId = u.split("/").at(-1)!;
    r = { status: 200, body: sessionDocs[sessionId] || { id: sessionId, shop: "SuperITMall", status: "open", messages: sessionMessages, assigned_to: null } };
  } else if (u.endsWith("/api/products/shopee/777")) {
    if (productLookupGate) await productLookupGate;
    r = { status: 200, body: { product: {
      item_id: "777",
      name: "Legacy product",
      price: 1290,
      shop_name: "SuperITMall",
      images: { image_id_list: ["legacy-image"] },
    } } };
  } else if (u.endsWith("/messages")) {
    r = { status: 200, body: { ok: true } };
  } else if (u.endsWith("/api/test-chat/buffer-status")) {
    r = { status: 200, body: { enabled: false, window_ms: 100, max_messages: 5 } };
  } else if (u.endsWith("/api/system/shopee-stickers")) {
    r = { status: 200, body: { packs: [{ pid: "p1", name: "Pack 1" }] } };
  } else if (u.includes("/api/system/shopee-stickers?pack_id=")) {
    r = { status: 200, body: { stickers: [{ sid: "s1", url: "https://sticker.test/s1.png" }] } };
  } else if (u.endsWith("/api/catalog/shops")) {
    r = { status: 200, body: { shops: ["SuperITMall"] } };
  } else {
    r = { status: 200, body: {} };
  }
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
};

const dispatchCalls = () => fetchLog.filter((c) => c.url.endsWith("/api/test-chat/dispatch"));
const persistCalls = () => fetchLog.filter((c) => c.url.endsWith("/messages") && c.method === "POST");
const flush = () => new Promise((r) => setTimeout(r, 40));

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

async function main() {
// ─── harness ────────────────────────────────────────────────────────────
const mocks = await import("./test-testchat-client-mocks.mjs");
const { TestChatClient } = await import("../src/components/chat/TestChatClient");

function render() {
  (mocks as any).__beginRender();
  return (TestChatClient as any)({ platform: "shopee" });
}
function* walk(node: any): Generator<any> {
  if (!node || typeof node !== "object") return;
  yield node;
  const ch = node.props?.children;
  for (const c of Array.isArray(ch) ? ch : [ch]) yield* walk(c);
}
function findPath(node: any, pred: (n: any) => boolean): any[] | undefined {
  if (!node || typeof node !== "object") return undefined;
  if (pred(node)) return [node];
  const ch = node.props?.children;
  for (const child of Array.isArray(ch) ? ch : [ch]) {
    const path = findPath(child, pred);
    if (path) return [node, ...path];
  }
  return undefined;
}
function findAll(root: any, pred: (n: any) => boolean): any[] {
  const out: any[] = [];
  for (const n of walk(root)) if (pred(n)) out.push(n);
  return out;
}
const cells = () => (mocks as any).__cells();
const historyRef = () => cells().filter((c: any) => c.kind === "ref")[0];
const messagesState = () => cells().filter((c: any) => c.kind === "state")[0].value;

async function mount() {
  (mocks as any).__reset();
  fetchLog.length = 0;
  (mocks as any).__toastLog.length = 0;
  render();
  // run mount effects (loadShops/loadSessions/buffer-status/etc.) — real fns
  for (const c of cells()) if (c.kind === "effect") await c.fn();
  await flush();
}
function startSessionLoad(index = 0) {
  const tree = render();
  const rows = findAll(tree, (n) => n.props?.role === "button" && n.props?.tabIndex === 0 && typeof n.props.onClick === "function");
  return rows[index].props.onClick({});
}
async function selectSession(index = 0) {
  await startSessionLoad(index);
  await flush();
}
async function typeAndSend(text: string) {
  let tree = render();
  findAll(tree, (n) => n.type === "textarea")[0]
    .props.onChange({ target: { value: text, style: {}, scrollHeight: 10 } });
  tree = render();
  findAll(tree, (n) => n.type === "textarea")[0]
    .props.onKeyDown({ key: "Enter", shiftKey: false, preventDefault() {} });
  await flush();
}
const toasts = () => (mocks as any).__toastLog as [string, string][];

// ─── A. no-session send → zero mutation ─────────────────────────────────
console.log("\n[A] send โดยไม่เลือก session — reject ก่อน mutation ใดๆ");
await mount();                       // no session selected
await typeAndSend("คำถามทดสอบ");
check("dispatch request = 0", dispatchCalls().length === 0,
  `got ${dispatchCalls().length}`);
check("persist POST = 0", persistCalls().length === 0,
  `got ${persistCalls().length}`);
check("historyRef ว่าง", historyRef().current.length === 0,
  `got ${JSON.stringify(historyRef().current)}`);
check("ไม่มี user bubble ใน messages",
  messagesState().every((m: any) => m.role !== "user"));
check("toast เตือนให้สร้าง/เลือกแชท (ไทย)",
  toasts().some(([, m]) => /เลือกแชท|สร้างแชท|เลือก conversation/i.test(m)),
  `toasts=${JSON.stringify(toasts())}`);

// ─── B. non-2xx → render actual detail/error ────────────────────────────
console.log("\n[B] non-2xx dispatch → render detail/error จริง");
await mount();
await selectSession();
dispatchResponder = { status: 422, body: { detail: "session_id is required" } };
await typeAndSend("รุ่น IMILAB W01 เชื่อมต่อกับ Strava ได้ไหม");
const html422 = messagesState().map((m: any) => m.html || "").join("\n");
check("422 → แสดง detail จริง", html422.includes("session_id is required"),
  `html=${html422.slice(0, 200)}`);
check("422 → ไม่ render (ไม่มีคำตอบ)", !html422.includes("(ไม่มีคำตอบ)"));

await mount();
await selectSession();
dispatchResponder = { status: 500, body: { status: "bot_error", error: "NameError: snap" } };
await typeAndSend("คำถามที่สอง");
const html500 = messagesState().map((m: any) => m.html || "").join("\n");
check("500 → แสดง error จริง", html500.includes("NameError: snap"),
  `html=${html500.slice(0, 200)}`);
check("500 → ไม่ render (ไม่มีคำตอบ)", !html500.includes("(ไม่มีคำตอบ)"));

// ─── C. failed direct turn ต้องไม่เข้า history/persist ──────────────────
console.log("\n[C] failed direct turn → ไม่เข้า historyRef/session persist");
await mount();
await selectSession();
dispatchResponder = { status: 500, body: { status: "bot_error", error: "boom" } };
await typeAndSend("คำถามที่ล้มเหลว");
check("historyRef ว่างหลัง 500", historyRef().current.length === 0,
  `got ${JSON.stringify(historyRef().current)}`);
check("persist POST = 0 หลัง 500", persistCalls().length === 0,
  `got ${persistCalls().length}`);

// ─── D. retry หลัง 500 → คำถามไม่ซ้ำ ────────────────────────────────────
console.log("\n[D] retry หลัง 500 → dispatch body มีคำถามครั้งเดียว");
dispatchResponder = { status: 200, body: { status: "bot_answered", answer: "ตอบแล้ว" } };
await typeAndSend("คำถามที่ล้มเหลว");
const retryBody = dispatchCalls().at(-1)?.body;
const retryHist = (retryBody?.history || []).filter((h: any) => h.role === "user");
check("retry history ไม่มีคำถามซ้ำ", retryHist.length === 0,
  `history=${JSON.stringify(retryBody?.history)}`);
check("historyRef = [user,model] ครั้งเดียว",
  historyRef().current.length === 2
    && historyRef().current[0].role === "user"
    && historyRef().current[1].role === "model",
  `got ${JSON.stringify(historyRef().current)}`);

// ─── E. terminal dispatch persist user+model ครั้งเดียว ────────────────
console.log("\n[E] successful dispatch → persist user+model exactly once");
const per = persistCalls();
check("persist POST = 2 (user+model)", per.length === 2,
  `got ${per.length}`);
check("persist[0] = user turn", per[0]?.body?.message?.role === "user"
  && per[0]?.body?.message?.text === "คำถามที่ล้มเหลว");
check("persist[1] = model turn", per[1]?.body?.message?.role === "model"
  && per[1]?.body?.message?.text === "ตอบแล้ว");
check("shop options and sessions use Next APIs; no observed call uses Python proxy",
  fetchLog.some((c) => c.url.includes("/api/catalog/shops"))
    && fetchLog.some((c) => c.url.includes("/api/test-chat/sessions"))
    && fetchLog.every((c) => !c.url.includes("/api/chatbot")));

// ─── F. order_sn is paired with the customer's typed question ────────────
console.log("\n[F] order_sn ถูกส่งกับคำถามที่ลูกค้าพิมพ์");
await mount();
await selectSession();
let tree = render();
const orderSnInput = findAll(tree, (n) => n.type === "input" && n.props?.id === "test-chat-order-sn")[0];
orderSnInput.props.onChange({ target: { value: "ORDER-123" } });
await typeAndSend("ออเดอร์นี้จัดส่งหรือยัง");
const orderCall = dispatchCalls().at(-1);
check("dispatch คงคำถามของลูกค้า", orderCall?.body?.message === "ออเดอร์นี้จัดส่งหรือยัง",
  `body=${JSON.stringify(orderCall?.body)}`);
check("dispatch แนบ order_sn เดียวกับคำถาม", orderCall?.body?.order_sn === "ORDER-123",
  `body=${JSON.stringify(orderCall?.body)}`);

// ─── G. catalog send simulates an inbound customer product card ─────────
console.log("\n[G] กดส่งสินค้า → จำลองการ์ดลูกค้าและตอบผ่าน test dispatch");
await mount();
await selectSession();
dispatchResponder = { status: 200, body: { status: "bot_answered", answer: "สินค้าได้รับการตอบ" } };
tree = render();
const productTabButton = findAll(tree, (n) => n.type === "button"
  && JSON.stringify(n.props?.children).includes("สินค้า"))[0];
check("แผงขวามีแท็บ catalog สินค้า", !!productTabButton);
if (productTabButton) {
  productTabButton.props.onClick();
  tree = render();
  const productsPanel = findAll(tree, (n) => n.type === "ui:ProductsTab")[0];
  check("catalog รับ platform และร้านของ Test Chat",
    productsPanel?.props?.conversation?.platform === "shopee"
      && productsPanel?.props?.conversation?.shop_name === "SuperITMall",
    `props=${JSON.stringify(productsPanel?.props?.conversation)}`);
  const productPath = findPath(tree, (n) => n.type === "ui:ProductsTab");
  const productSidebar = productPath?.find((n) => n.type === "aside");
  const productSidebarClass = String(productSidebar?.props?.className || "");
  check("desktop product sidebar preserves flex layout",
    productSidebarClass.includes("hidden lg:flex")
      && !productSidebarClass.includes("hidden lg:block"),
    `sidebar=${productSidebarClass}`);
  check("catalog อยู่ในพื้นที่เลื่อนที่ถูกจำกัดขอบเขต",
    productPath?.at(-2)?.type === "div"
      && String(productPath.at(-2)?.props?.className || "").includes("overflow-hidden")
      && String(productPath.at(-2)?.props?.className || "").includes("min-h-0")
      && String(productPath.at(-2)?.props?.className || "").includes("flex-col"),
    `wrapper=${productPath?.at(-2)?.props?.className}`);
  const product = {
    itemid: "987654321",
    name: "Black Shark sample",
    price: 3490,
    images: { image_url_list: ["https://cdn.test/product.jpg"] },
    shopname: "SuperITMall",
  };
  const card = {
    item_id: "987654321",
    name: "Black Shark sample",
    price: 3490,
    image: "https://cdn.test/product.jpg",
    shop: "SuperITMall",
    platform: "shopee",
  };
  await productsPanel?.props?.onSendProduct(product, card);
  await flush();
  const productCall = dispatchCalls().at(-1);
  check("dispatch ใช้ tag สินค้า inbound", productCall?.body?.message === "[สินค้า: 987654321]",
    `body=${JSON.stringify(productCall?.body)}`);
  check("การ์ดสินค้าปรากฏเป็นข้อความฝั่งลูกค้า",
    messagesState().some((m: any) => m.role === "user" && m.userProduct?.item_id === "987654321"));
  const savedProductMessage = persistCalls().find((c) => c.body?.message?.role === "user"
    && c.body.message.text === "[สินค้า: 987654321]")?.body?.message;
  check("บันทึก product card พร้อมข้อความลูกค้า",
    savedProductMessage?.message_type === "item"
      && savedProductMessage?.products?.[0]?.item_id === "987654321",
    `message=${JSON.stringify(savedProductMessage)}`);
  check("bubble ส่งการ์ดเข้า MessageContent แบบ item",
    findAll(render(), (n) => n.props?.msg?.message_type === "item"
      && n.props?.msg?.products?.[0]?.item_id === "987654321").length === 1);
  check("มีคำตอบจาก bot หลังจำลองการ์ดสินค้า",
    messagesState().some((m: any) => m.role === "bot" && String(m.html || "").includes("สินค้าได้รับการตอบ")));
  check("การส่งการ์ดใช้ test dispatch เท่านั้น",
    fetchLog.some((c) => c.url.endsWith("/api/test-chat/dispatch"))
      && fetchLog.every((c) => !/\/api\/(chat|messages\/send)/.test(c.url)));
}

// ─── H. persisted and legacy item messages restore product cards ─────────
console.log("\n[H] โหลด session คืนค่าการ์ดสินค้าใหม่และกู้การ์ด legacy ด้วย item_id");
const savedCard = {
  item_id: "987654321",
  name: "Black Shark sample",
  price: 3490,
  image: "https://cdn.test/product.jpg",
  shop: "SuperITMall",
  platform: "shopee",
};
sessionMessages = [{
  role: "user",
  text: "[สินค้า: 987654321]",
  message_type: "item",
  products: [savedCard],
  timestamp: "2026-12-01T00:00:00.000Z",
}];
await mount();
await selectSession();
check("โหลด ProductCard ที่บันทึกไว้กลับมาแสดง",
  findAll(render(), (n) => n.props?.msg?.message_type === "item"
    && n.props?.msg?.products?.[0]?.name === "Black Shark sample").length === 1);

sessionMessages = [{ role: "user", text: "[สินค้า: 777]", timestamp: "2026-12-01T00:00:00.000Z" }];
await mount();
await selectSession();
const legacyCard = findAll(render(), (n) => n.props?.msg?.message_type === "item"
  && n.props?.msg?.products?.[0]?.item_id === "777")[0]?.props?.msg?.products?.[0];
check("กู้การ์ด legacy จาก product lookup", legacyCard?.name === "Legacy product"
  && legacyCard?.price === 1290
  && legacyCard?.image === "https://cf.shopee.co.th/file/legacy-image",
  `card=${JSON.stringify(legacyCard)}`);
check("legacy card ใช้ endpoint สินค้าแบบอ่านอย่างเดียว",
  fetchLog.some((c) => c.url.endsWith("/api/products/shopee/777") && c.method === "GET"));

// ─── I. a slower legacy lookup cannot replace a newer selected session ───
console.log("\n[I] product lookup เก่าต้องไม่เขียนทับ session ที่เลือกใหม่");
visibleSessions = [
  { id: "sess_legacy", shop: "SuperITMall", title: "legacy", message_count: 1 },
  { id: "sess_new", shop: "SuperITMall", title: "new", message_count: 1 },
];
sessionDocs.sess_legacy = { id: "sess_legacy", shop: "SuperITMall", status: "open", messages: [
  { role: "user", text: "[สินค้า: 777]", timestamp: "2026-12-01T00:00:00.000Z" },
], assigned_to: null };
sessionDocs.sess_new = { id: "sess_new", shop: "SuperITMall", status: "open", messages: [
  { role: "user", text: "session ใหม่", timestamp: "2026-12-01T00:00:00.000Z" },
], assigned_to: null };
let releaseProductLookup!: () => void;
productLookupGate = new Promise<void>((resolve) => { releaseProductLookup = resolve; });
await mount();
const pendingLegacyLoad = startSessionLoad(0);
await flush();
await selectSession(1);
releaseProductLookup();
await pendingLegacyLoad;
await flush();
check("late product lookup ไม่แทนที่ข้อความของ session ใหม่",
  messagesState().some((m: any) => m.raw === "session ใหม่")
    && !messagesState().some((m: any) => m.userProduct?.item_id === "777"));

// ─── J. order card send → [order: sn] tag + order bubble + persist ───────
console.log("\n[J] ส่งการ์ดออเดอร์/สติกเกอร์เป็นลูกค้า และ reload คืน card/sticker");
visibleSessions = [{ id: "sess_1", shop: "SuperITMall", title: "canary", message_count: 0 }];
await mount();
await selectSession();
dispatchResponder = { status: 200, body: { status: "bot_answered", answer: "ตอบแล้ว" } };
tree = render();
findAll(tree, (n) => n.type === "input" && n.props?.id === "test-chat-order-sn")[0]
  .props.onChange({ target: { value: "ORDER-123" } });
tree = render();
const orderCardBtn = findAll(tree, (n) => n.type === "button"
  && typeof n.props?.title === "string" && n.props.title.includes("[order:"))[0];
check("มีปุ่มส่งการ์ดออเดอร์", !!orderCardBtn);
orderCardBtn.props.onClick({});
await flush();
const orderCardCall = dispatchCalls().at(-1);
check("dispatch ใช้ tag ออเดอร์ inbound", orderCardCall?.body?.message === "[order: ORDER-123]",
  `body=${JSON.stringify(orderCardCall?.body)}`);
check("bubble ออเดอร์เข้า MessageContent แบบ order",
  findAll(render(), (n) => n.props?.msg?.message_type === "order"
    && n.props?.msg?.order_sn === "ORDER-123").length === 1);
const savedOrder = persistCalls().find((c) => c.body?.message?.text === "[order: ORDER-123]")?.body?.message;
check("บันทึก order card พร้อม order_sn",
  savedOrder?.message_type === "order" && savedOrder?.order_sn === "ORDER-123",
  `message=${JSON.stringify(savedOrder)}`);

// ─── sticker picker → [สติกเกอร์] text เท่านั้น (ห้ามส่ง URL เข้า bot images) ───
await mount();
await selectSession();
tree = render();
const stickerBtn = findAll(tree, (n) => n.type === "button" && n.props?.["aria-label"] === "เลือกสติกเกอร์")[0];
check("มีปุ่มเลือกสติกเกอร์", !!stickerBtn);
stickerBtn.props.onClick();
await flush();
tree = render();
const packChip = findAll(tree, (n) => n.type === "button" && n.props?.children === "Pack 1")[0];
check("picker มี pack chips", !!packChip);
packChip.props.onClick({});
await flush();
tree = render();
const stickerItem = findAll(tree, (n) => n.type === "button" && n.props?.["aria-label"] === "เลือกสติกเกอร์ s1")[0];
check("picker แสดงสติกเกอร์จากแพ็ก", !!stickerItem);
stickerItem.props.onClick({});
await flush();
// เลือกแล้วกด Enter ส่ง (flow เดียวกับ botworker)
tree = render();
findAll(tree, (n) => n.type === "textarea")[0]
  .props.onKeyDown({ key: "Enter", shiftKey: false, preventDefault() {} });
await flush();
const stickerCall = dispatchCalls().at(-1);
check("dispatch ใช้ text placeholder สติกเกอร์", stickerCall?.body?.message === "[สติกเกอร์]",
  `body=${JSON.stringify(stickerCall?.body)}`);
check("ไม่ส่ง sticker URL เข้า bot images", !stickerCall?.body?.images,
  `images=${JSON.stringify(stickerCall?.body?.images)}`);
check("bubble สติกเกอร์เข้า MessageContent พร้อมรูป",
  findAll(render(), (n) => n.props?.msg?.message_type === "sticker"
    && n.props?.msg?.media?.url === "https://sticker.test/s1.png").length === 1);
const savedSticker = persistCalls().find((c) => c.body?.message?.text === "[สติกเกอร์]")?.body?.message;
check("บันทึก sticker พร้อม sticker_url",
  savedSticker?.message_type === "sticker" && savedSticker?.sticker_url === "https://sticker.test/s1.png",
  `message=${JSON.stringify(savedSticker)}`);

// ─── reload: persisted order/sticker + legacy text placeholders ───
sessionMessages = [
  { role: "user", text: "[order: ORDER-123]", message_type: "order", order_sn: "ORDER-123", timestamp: "2026-12-02T00:00:00.000Z" },
  { role: "user", text: "[สติกเกอร์]", message_type: "sticker", sticker_url: "https://sticker.test/s1.png", timestamp: "2026-12-02T00:00:01.000Z" },
  { role: "user", text: "[order: LEGACY-1]", timestamp: "2026-12-02T00:00:02.000Z" },
];
await mount();
await selectSession();
const loadedTree = render();
check("reload คืนการ์ดออเดอร์ที่บันทึก", findAll(loadedTree, (n) => n.props?.msg?.message_type === "order"
  && n.props?.msg?.order_sn === "ORDER-123").length === 1);
check("reload คืนสติกเกอร์พร้อมรูป", findAll(loadedTree, (n) => n.props?.msg?.message_type === "sticker"
  && n.props?.msg?.media?.url === "https://sticker.test/s1.png").length === 1);
check("reload กู้ legacy [order:] text เป็นการ์ด", findAll(loadedTree, (n) => n.props?.msg?.message_type === "order"
  && n.props?.msg?.order_sn === "LEGACY-1").length === 1);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
}
main();
