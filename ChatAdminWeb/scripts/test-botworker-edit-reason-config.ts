import { register } from "node:module";
register(new URL("./test-botworker-config-failclosed-hooks.mjs", import.meta.url));

type Mocks = typeof import("./test-botworker-config-failclosed-mocks.mjs");
type Config = typeof import("../src/backend/service/systemConfigService");

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  const mocks: Mocks = await import("./test-botworker-config-failclosed-mocks.mjs");
  const config: Config = await import("../src/backend/service/systemConfigService");

  const initial = await config.getBotWorkerReviewReasonCategories();
  assert(initial.includes("สเปคผิด") && initial.includes("ตอบไม่ได้"), "default edit reasons missing");

  const added = await config.addBotWorkerReviewReasonCategory("  หัวข้อที่แอดมินเพิ่ม  ", "admin_1");
  assert(added.ok, "valid custom category was rejected");
  assert(added.categories.includes("หัวข้อที่แอดมินเพิ่ม"), "trimmed category missing from result");

  const stored = mocks.fakeColl("system_configs")[0];
  assert(stored?.botworker_edit_reason_categories?.includes("หัวข้อที่แอดมินเพิ่ม"), "category not persisted in shared system config");
  assert(stored?.updated_by === "admin_1", "category creator not recorded on config update");

  const duplicate = await config.addBotWorkerReviewReasonCategory("หัวข้อที่แอดมินเพิ่ม", "admin_2");
  assert(duplicate.ok, "duplicate category should be idempotent");
  assert(duplicate.categories.filter((category) => category === "หัวข้อที่แอดมินเพิ่ม").length === 1, "duplicate category returned more than once");

  const blank = await config.addBotWorkerReviewReasonCategory("   ", "admin_1");
  assert(!blank.ok, "blank category accepted");
  const tooLong = await config.addBotWorkerReviewReasonCategory("ก".repeat(61), "admin_1");
  assert(!tooLong.ok, "category longer than 60 characters accepted");

  const rejected = await config.addBotWorkerReviewReasonCategory("  รอตรวจหลักฐาน  ", "admin_2", "reject");
  assert(rejected.ok && rejected.category === "รอตรวจหลักฐาน", "rejection heading was not trimmed and saved");
  const rejectChoices = await config.getBotWorkerReviewReasonCategories("reject");
  const editChoices = await config.getBotWorkerReviewReasonCategories();
  assert(rejectChoices.includes("สเปคผิด") && rejectChoices.includes("รอตรวจหลักฐาน"), "rejection headings missing");
  assert(!rejectChoices.includes("หัวข้อที่แอดมินเพิ่ม") && !editChoices.includes("รอตรวจหลักฐาน"), "edit and rejection lists were mixed");
  const rejectionDuplicate = await config.addBotWorkerReviewReasonCategory("รอตรวจหลักฐาน", "admin_3", "reject");
  assert(rejectionDuplicate.ok && !rejectionDuplicate.added, "duplicate rejection heading was added");
  assert(mocks.fakeColl("system_configs")[0]?.botworker_rejection_reason_categories?.includes("รอตรวจหลักฐาน"), "rejection heading not persisted");

  console.log("PASS shared BotWorker edit and rejection heading storage");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
