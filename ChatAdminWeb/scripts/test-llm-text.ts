// test-llm-text.ts — llmTextService: provider/model/key จาก llm_config + ai_usage ทุก call (fake mongo + stub fetch; ไม่เรียก provider จริง)
// รัน: node --import tsx scripts/test-llm-text.ts
import { register } from "node:module";
register(new URL("./test-llm-text-hooks.mjs", import.meta.url));

const results: { name: string; ok: boolean }[] = [];
function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }

type Mocks = typeof import("./test-botworker-review-mocks.mjs");
let mocks: Mocks;
let generateText: typeof import("../src/backend/service/llmTextService").generateText;

const realFetch = globalThis.fetch;
const fetchCalls: { url: string; init: any }[] = [];
function stubFetch(status: number, body: unknown) {
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: any, init: any) => {
    fetchCalls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}
const seedCfg = (cfg: Record<string, unknown>) =>
  mocks.fakeColl("system_configs").push({ config_key: "llm_config", keys: [], models: {}, ...cfg });
const usageDocs = () => mocks.fakeColl("ai_usage") as any[];
const ctx = { path: "handoff_ask", shop: "TestShop", conv_id: "c1", platform: "shopee", request_id: "r1" };
const call = () => generateText({ system: "sys", prompt: "p", usage: ctx });

async function test(name: string, fn: () => Promise<void>) {
  mocks.resetState();
  delete process.env.AI_USAGE_LOG;
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (e: any) { results.push({ name, ok: false }); console.log(`FAIL ${name}\n     ${e?.message || e}`); }
  finally { globalThis.fetch = realFetch; }
}

async function main() {
  mocks = await import("./test-botworker-review-mocks.mjs");
  ({ generateText } = await import("../src/backend/service/llmTextService"));

  await test("U1 gemini success → text + ai_usage doc (tokens/cost/ctx), key only in header", async () => {
    seedCfg({ keys: ["SECRET-GEMINI-KEY"], models: { chat: "gemini-test" } });
    stubFetch(200, { candidates: [{ content: { parts: [{ text: " สวัสดีครับ " }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } });
    assert(await call() === "สวัสดีครับ", "text not returned/trimmed");
    assert(fetchCalls[0].url.includes("models/gemini-test:generateContent") && !fetchCalls[0].url.includes("SECRET"), "wrong model/url or key in url");
    assert(fetchCalls[0].init.headers["x-goog-api-key"] === "SECRET-GEMINI-KEY", "key not sent in header");
    const [d] = usageDocs();
    assert(usageDocs().length === 1 && d.status === "success" && d.provider === "gemini" && d.model === "gemini-test" && d.path === "handoff_ask", "usage doc basics wrong");
    assert(d.prompt_tokens === 100 && d.output_tokens === 20 && d.total_tokens === 120 && d.usage_available === true, "tokens wrong");
    assert(Math.abs(d.est_cost_usd - (100 * 0.30 + 20 * 2.50) / 1e6) < 1e-12, `cost ${d.est_cost_usd}`);
    assert(d.shop === "TestShop" && d.conv_id === "c1" && d.platform === "shopee" && d.request_id === "r1" && d.key_ref === "k0" && d.ts instanceof Date, "ctx/key_ref/ts wrong");
    assert(!JSON.stringify(d).includes("SECRET"), "key leaked into ai_usage");
  });

  await test("U2 http error → throws, ai_usage status=error without usage", async () => {
    seedCfg({ keys: ["k1"] });
    stubFetch(500, {});
    let err = "";
    try { await call(); } catch (e: any) { err = e.message; }
    assert(err === "llm_http_500", `threw ${err}`);
    const [d] = usageDocs();
    assert(usageDocs().length === 1 && d.status === "error" && d.error === "llm_http_500" && d.usage_available === false && d.est_cost_usd === null && d.total_tokens === 0, "error usage doc wrong");
  });

  await test("U3 openrouter provider: bearer key, google/ model prefix, real cost from usage", async () => {
    seedCfg({ providers: { chat: "openrouter" }, openrouter_keys: ["OR-KEY"], models: { chat: "gemini-test" } });
    stubFetch(200, { choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 50, completion_tokens: 10, cost: 0.0004 } });
    assert(await call() === "ok", "text wrong");
    const body = JSON.parse(fetchCalls[0].init.body);
    assert(fetchCalls[0].url.endsWith("/chat/completions") && fetchCalls[0].init.headers.authorization === "Bearer OR-KEY" && body.model === "google/gemini-test" && body.usage.include === true, "openrouter request wrong");
    const [d] = usageDocs();
    assert(d.provider === "openrouter" && d.model === "google/gemini-test" && d.est_cost_usd === 0.0004 && d.total_tokens === 60, "openrouter usage doc wrong");
  });

  await test("U4 AI_USAGE_LOG=0 disables persistence; no key → throws without a call", async () => {
    seedCfg({ keys: ["k1"] });
    process.env.AI_USAGE_LOG = "0";
    stubFetch(200, { candidates: [{ content: { parts: [{ text: "x" }] } }] });
    await call();
    assert(usageDocs().length === 0, "usage persisted with kill-switch");
    mocks.resetState(); delete process.env.AI_USAGE_LOG;
    stubFetch(200, {});
    let err = "";
    try { await call(); } catch (e: any) { err = e.message; }
    assert(err === "llm_key_missing" && fetchCalls.length === 0 && usageDocs().length === 0, "no-key path called provider or logged usage");
  });

  await test("U5 empty text → throws but the paid call is still recorded once", async () => {
    seedCfg({ keys: ["k1"] });
    stubFetch(200, { candidates: [{ content: { parts: [{ text: "  " }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1 } });
    let err = "";
    try { await call(); } catch (e: any) { err = e.message; }
    assert(err === "llm_empty" && usageDocs().length === 1 && usageDocs()[0].status === "success" && usageDocs()[0].total_tokens === 6, "empty-text usage wrong");
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main();
