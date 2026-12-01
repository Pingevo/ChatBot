// llmTextService — เรียก LLM ครั้งเดียวคืนข้อความ (ใช้ provider/model/key จาก llm_config เดียวกับบอท Python)
//   ไม่ retry/ไม่ log key — ผู้เรียกต้องมี fallback เองเมื่อ throw
//   ทุก call (สำเร็จ/ล้ม) บันทึก ai_usage schema เดียวกับ llm.py `_persist_usage` (kill-switch AI_USAGE_LOG=0; ห้าม throw)
import { getCollection } from "../db/mongoClient";
import { getRuntimeLlm } from "./llmConfigService";

const OPENROUTER_BASE = (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").trim().replace(/\/$/, "");
// ราคา gemini-3.5-flash-lite ต่อ 1M tokens (USD) — ค่าเดียวกับ llm.py _GEMINI_COST_PER_M
const COST_PER_M = { prompt: 0.30, output: 2.50 };

export interface UsageContext {
  path: string;
  shop?: string;
  conv_id?: string;
  platform?: string;
  request_id?: string;
}

async function persistUsage(doc: Record<string, unknown>, ctx: UsageContext): Promise<void> {
  if (process.env.AI_USAGE_LOG === "0") return;
  try {
    const coll = await getCollection("ai_usage");
    await coll.insertOne({
      ts: new Date(), ...doc, path: ctx.path,
      ...Object.fromEntries((["shop", "conv_id", "platform", "request_id"] as const).filter((k) => ctx[k]).map((k) => [k, ctx[k]])),
    });
  } catch {
    // measurement ห้ามทำ request พัง
  }
}

export async function generateText(opts: {
  system: string;
  prompt: string;
  usage: UsageContext;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<string> {
  const llm = await getRuntimeLlm("chat");
  if (!llm) throw new Error("llm_key_missing");
  const started = Date.now();
  const signal = AbortSignal.timeout(opts.timeoutMs ?? 8000);
  const temperature = opts.temperature ?? 0.9;
  const maxTokens = opts.maxTokens ?? 500;
  const or = llm.provider === "openrouter";
  const model = or && !llm.model.includes("/") ? `google/${llm.model}` : llm.model;
  const logged = { model, provider: llm.provider, key_ref: llm.keyRef };
  try {
    const res = or
      ? await fetch(`${OPENROUTER_BASE}/chat/completions`, {
          method: "POST", signal,
          headers: { "content-type": "application/json", authorization: `Bearer ${llm.key}` },
          body: JSON.stringify({
            model, temperature, max_tokens: maxTokens, usage: { include: true },
            messages: [{ role: "system", content: opts.system }, { role: "user", content: opts.prompt }],
          }),
        })
      : await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST", signal,
          headers: { "content-type": "application/json", "x-goog-api-key": llm.key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: opts.system }] },
            contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
            generationConfig: { temperature, maxOutputTokens: maxTokens },
          }),
        });
    if (!res.ok) throw new Error(`llm_http_${res.status}`);
    const data = await res.json() as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
      candidates?: { content?: { parts?: { text?: string }[] } }[];
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = or
      ? data.choices?.[0]?.message?.content
      : data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("");
    const pt = (or ? data.usage?.prompt_tokens : data.usageMetadata?.promptTokenCount) ?? 0;
    const ot = (or ? data.usage?.completion_tokens : data.usageMetadata?.candidatesTokenCount) ?? 0;
    await persistUsage({
      ...logged, status: "success", elapsed_ms: Date.now() - started,
      prompt_tokens: pt, output_tokens: ot, total_tokens: pt + ot, usage_available: true,
      est_cost_usd: (or ? data.usage?.cost : undefined) ?? (pt * COST_PER_M.prompt + ot * COST_PER_M.output) / 1_000_000,
    }, opts.usage);
    if (!text?.trim()) throw new Error("llm_empty");
    return text.trim();
  } catch (e) {
    const error = e instanceof Error ? e.message : "llm_error";
    // llm_empty บันทึกไปแล้วตอนสำเร็จ (มี token) — ที่เหลือ = call ล้ม ไม่มี usage
    if (error !== "llm_empty") {
      await persistUsage({
        ...logged, status: "error", error: error.startsWith("llm_http_") ? error : (e as Error)?.name === "TimeoutError" ? "llm_timeout" : "llm_error",
        elapsed_ms: Date.now() - started, prompt_tokens: 0, output_tokens: 0, total_tokens: 0, usage_available: false, est_cost_usd: null,
      }, opts.usage);
    }
    throw e;
  }
}
