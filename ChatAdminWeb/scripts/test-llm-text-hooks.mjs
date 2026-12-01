// Node module hooks for test-llm-text.ts — redirect เฉพาะ mongoClient ไปที่ fake mongo (llmConfigService/llmTextService รันจริง)
const MOCK_URL = new URL("./test-botworker-review-mocks.mjs", import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  const resolved = await nextResolve(specifier, context);
  return resolved.url.includes("/src/backend/db/mongoClient.") ? { url: MOCK_URL, shortCircuit: true } : resolved;
}
