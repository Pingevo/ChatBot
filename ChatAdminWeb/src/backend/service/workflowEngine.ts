// Workflow Engine — รัน flow + resume + eval condition + ทำ action
// (แบบ Zaapi Flow Builder — อ้างอิง docs/plans/workflow-planner.md)
//
// Pipeline ที่เสียบใน processMessage:
//   ① Active Flow Resume (เสมอ ไม่สน priority)
//   ② Priority (workflow_first / trigger_first / both)
//   ③ บอท (เหมือนเดิม — engine ไม่แตะ pipeline ของบอท)
//
// ⚠️ SAFETY:
//   - ไม่ call platform API (Shopee/TikTok/Lazada) ใดๆ
//   - คำตอบ/ข้อความที่ flow ส่ง → ส่งกลับให้ caller เป็น delivered[]
//     worker path: caller เก็บลง shadow_replies / test chat path: caller ส่งกลับ client render
//   - send_http ผ่าน isSafeFetchUrl (SSRF guard) เหมือน systemConfigService
import { Document } from "mongodb";
import { createHash } from "node:crypto";
import { getCollection, COLLECTIONS } from "../db/mongoClient";
import { botworkerRuntime } from "./botworkerRuntime";
import { getSystemConfig, type Platform } from "./systemConfigService";
import { withScope, type BotworkerCycleScope } from "./botworkerRuntime";
import { workflowService, type WorkflowDoc, type WorkflowNode, isMultiBranchCondition, type ConditionBranch, isPhase2WaitConfig, type WaitForReplyConfig, WAIT_BRANCH, isPhase3AddLabelConfig } from "./workflowService";
import { callBot } from "./botCallService";
import { getConversation, closeConversation, type ProblemCategory } from "./conversationService";
import { resolveTemplate, type TemplateVars } from "./templateService";
import { getHistoryForBot, getGroupedHistoryForBot, toBotImages } from "./messageService";
import { handoffService, type HandoffOutcomeState } from "./handoffService";
import { matchTrigger, type TriggerDoc } from "./triggerService";
import { getCustomer } from "./customerService";
import { logAdminEvent } from "./adminLogService";
// ⚡ botworker parallel — test store + sandbox event log (ใช้เมื่อ msg.testSource มี)
import { testStatusConversationService, type TestSource } from "./testStatusConversationService";
import { applyBotTags } from "./botAutoTags";
import { statusConversationService } from "./statusConversationService";
import { logBotworkerEvent } from "./botworkerEventService";
import { isSafeFetchUrl } from "../lib/urlSafety";
import { hasCanonicalConditions, evalCanonicalConditions, hasCanonicalAssignment, pickCanonicalAssignee, canonicalTriggerMatches, canonicalEventMatches, boundLocalIds } from "./workflowCanonicalEval";

// ─── Types ────────────────────────────────────────────────

export interface WorkflowRunDoc extends Document {
  run_id: string;
  workflow_id: string;
  workflow_version: number;
  conversation_id: string;
  shop_id: string;
  // ⚡ config identity ของ run — freeze ตอนสร้าง (timeout/resume path ไม่มี msg ctx)
  //   absent = legacy run ก่อน field นี้ → reader ใช้ shop_id (semantics เดิม)
  config_shop_key?: string;
  platform: Platform;
  customer_id?: string;

  status: "running" | "waiting_for_reply" | "waiting_for_timer" | "completed" | "cancelled" | "errored";
  current_node_id: string;        // node ที่กำลังอยู่ / รออยู่
  waiting_for?: "next_message" | "timer";
  resume_at?: Date;               // ⚡ delay node — เวลาที่ timer ต้องปลุก run (sweep เจอ resume_at<=now)

  // ⚡ Phase 2 — wait_for_reply retry/timeout state
  wait_retry_count?: number;      // จำนวนครั้งที่ถามซ้ำ (reset ทุกครั้งที่เข้า wait node ใหม่)
  wait_started_at?: Date;         // เวลาที่เริ่มรอล่าสุด (สำหรับ per-node timeout)
  wait_node_id?: string;          // wait node ที่กำลังรออยู่ (สำหรับ background checker)

  // ⚡ canonical (Zaapi) branch-aware waits — wfr/button-template/ai-bot:
  //   reply_branch   = edge branch เมื่อลูกค้าตอบ (wfr-success / btn-template-condition-index-N resolver)
  //   timer_branch   = edge branch เมื่อ resume_at หมดเวลา (wfr-no-respond / ai-chatbot-timeout / btn-template-expired)
  //   wait_buttons   = button titles ของ send_button_template — ใช้ match reply → index branch; ไม่ match → none-selected
  //   park_kind      = "ai_bot" → run park ให้ AI จัดการ (escalate ผ่าน escalateAiRun)
  reply_branch?: string;
  timer_branch?: string;
  wait_buttons?: string[];
  park_kind?: "ai_bot";

  // ตัวแปรสะสมระหว่าง node (เช่น bot_answer, customer_reply, _jumps)
  context: Record<string, unknown>;

  // ⚡ botworker parallel — sandbox source ที่ run นี้ถูกสร้าง (persist ไว้กับ run
  //   เพื่อให้ timeout checker/resume ยังเขียน test store ไม่ใช่ของจริง)
  test_source?: string;

  // ผลลัพธ์สุดท้าย
  outcome?: "actioned" | "no_match" | "condition_false" | "error" | "timeout" | "cancelled_by_admin" | "retry_exceeded" | "no_reply";

  // ⚡ botworker Part 1B — run ผูกกับ claim ที่เรียก engine (idempotent match/run)
  operation_key?: string;
  // ⚡ result snapshot — retry ด้วย operation_key เดิมคืนผลนี้ ไม่ re-run graph
  result?: {
    status: string;
    detail: string;
    delivered: DeliveredMessage[];
    handoff?: { agentId: string | null; reason: string; state: Exclude<HandoffOutcomeState, "failed"> };
  };

  // ⚡ run ownership — สอง worker ห้ามเดิน graph พร้อมกันบน run เดียว
  //   (เฉพาะ op-key callers — botworker; legacy callers ไม่มี = adopt ได้เมื่อ reclaim)
  owner_id?: string;
  fencing_token?: number;
  lease_expires_at?: Date;
  // ⚡ resume dedupe — resume_results[operation_key] = ผล resume เดิม
  //   (crash หลัง resume commit ก่อน caller finalize → คืนผลนี้ ไม่เดิน graph ซ้ำ)
  resume_results?: Record<string, EngineResult>;

  started_at: Date;
  updated_at: Date;
  completed_at?: Date;
  error?: string;
}

export interface EngineMessage {
  message_id: string;
  conversation_id: string;
  shop_id: string;           // transport domain — run records / runtime identity
  // ⚡ config_shop_key = domain ของ workflow shop_ids[] / assignment pool — required:
  //   caller ต้องผ่าน config identity ชัดเจน (botworker = resolved pair; test-chat =
  //   shop param ตรงๆ) — ไม่มี transport-id fallback
  config_shop_key: string;
  // ⚡ shopname = catalog key ของ /chat `shop` — absent (non-worker caller) → engine
  //   derive จาก conv.shop_name (catalog domain เดียวกัน — ไม่ใช่ transport identity)
  shopname?: string;
  platform: Platform;
  text: string;
  customer_id?: string;
  // history สำหรับ let_ai_respond — ถ้าไม่ส่งมา engine ดึงเองจาก messages (worker path)
  history?: { role: "user" | "model"; text: string }[];
  // ⚡ Phase 1A multimodal — media URLs (image/video) ของ turn ปัจจุบัน
  //    EngineMessage ไม่มี raw_payload → toBotImages(msg) คืน [] เสมอ
  //    ให้ worker ส่ง botImages มาตรงๆ แทน เพื่อกันทิ้ง video URL ใน let_ai_respond
  images?: string[];
  // ⚡ botworker parallel — ถ้ามี → node side-effects/conditions เขียน+อ่าน test_status_conversation[testSource]
  //    แทน status_conversation/conversations จริง (worker ส่ง "botworker" เสมอ)
  testSource?: string;
  // ⚡ botworker Part 1B — deterministic op key ของ claim ที่เรียก engine
  //    crash retry ด้วย key เดิม → engine คืนผล run เดิม ไม่ deliver/assign ซ้ำ
  operation_key?: string;
  // ⚡ current-batch exclusion — message_ids ของ batch ที่กำลังประมวลผล
  //    let_ai_respond ส่งต่อให้ getGroupedHistoryForBot กัน current turn ซ้ำใน history
  //    (worker ส่ง ctx.message_ids; non-botworker callers ไม่ส่ง → behavior เดิม)
  exclude_message_ids?: string[];
  // ⚡ claim/era cancellation signal — let_ai_respond ส่งต่อให้ callBot:
  //   queued outbound ออกเมื่อ kill switch/ownership ตาย + bounded timeout ใน callBot
  //   (botworker paths เท่านั้น; non-botworker callers ไม่ส่ง → behavior เดิม)
  signal?: AbortSignal;
}

export interface DeliveredMessage {
  text: string;
  source: string;    // "workflow.send_message" | "workflow.let_ai_respond" | "workflow.stay_retry"
  node_id: string;
  image_url?: string; // ⚡ Zaapi send_message type=image — media passthrough ไป delivery pipeline
  products?: unknown[]; // ⚡ let_ai_respond → persist ลง shadow doc.bot_products (send_card identity verify)
  request_id?: string; // ⚡ R5 — let_ai_respond → shadow doc.request_id (turn correlation)
  chat_engine?: "legacy" | "v2" | "v3" | "v4";
}

export type EngineResult = {
  detail: string;
  delivered: DeliveredMessage[];
  run_id?: string;
  workflow_id?: string;
  handoff?: { agentId: string | null; reason: string; state: Exclude<HandoffOutcomeState, "failed"> };
} & (
  // ⚡ "in_flight" = run/op กำลังถูก owner อื่น execute อยู่ — retryable, ห้ามถือเป็น
  //   terminal; "no_match" = ไม่มี workflow ที่ applicable (รวม resume บน run ที่จบ
  //   แล้ว — ข้อความไม่ถูก flow ใดกิน → caller dispatch ต่อได้)
  | { status: "actioned" | "resumed" | "no_match" | "exit_to_bot" | "exit_drop" | "in_flight";
      recoverable?: undefined }
  // ⚡ error ต้อง declare recoverability เสมอ (type บังคับ): false = matched-path
  //   death (run committed แล้วตาย — side effect อาจเกิดโดยไม่มีหลักฐาน) caller ห้าม
  //   fallback; true = error ที่ op ไม่ได้ commit — caller fall through ได้
  | { status: "error"; recoverable: boolean }
);

/** result มาตรฐานเมื่อเสีย run ownership ระหว่างทาง — caller retry ได้ เดินต่อไม่ได้ */
function inFlightResult(runId: string, workflowId: string | undefined, detail: string): EngineResult {
  return { status: "in_flight", detail, delivered: [], run_id: runId, workflow_id: workflowId };
}

// ─── Constants ─────────────────────────────────────────────

// กัน infinite loop จาก jump_to / graph พัง — จบที่ 50 steps
const MAX_ENGINE_STEPS = 50;
const DEFAULT_STAY_RETRY_MESSAGE = "รบกวนพิมพ์ตอบตามหัวข้อที่ถามนะคะ เพื่อให้เราช่วยได้ถูกต้องค่ะ";

function genRunId(): string {
  return "wfr_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

// ⚡ deterministic run identity สำหรับ op-key callers — run เดียวต่อ (op key, workflow)
//   concurrent matchAndRun ด้วย key เดียว → _id ชน → E11000 → ใช้ run เดิมร่วมกัน
function opRunIdFor(operationKey: string, workflowId: string): string {
  return "wfr_" + createHash("sha256").update(`${operationKey}:${workflowId}`).digest("hex").slice(0, 20);
}

// ─── Run CRUD helpers ─────────────────────────────────────

async function getRunsCollection() {
  return getCollection<WorkflowRunDoc>(COLLECTIONS.workflowRuns);
}

// ─── Run ownership / fencing ───────────────────────────────
// ⚡ op-key runs มี owner_id+fencing_token+lease — caller ที่ "ครอง" run ต้อง
//   เขียนผ่าน ownedUpdateRun เท่านั้น (CAS owner_id=self + fencing_token=snapshot)
//   lease renewal ฝังทุก mutation = heartbeat ระหว่าง graph walk
//   legacy runs (ไม่มี owner) → unfenced — behavior เดิม

/** CAS write โดย owner — false = เสีย ownership (reclaim ไปแล้ว) → ห้ามเขียนทับ
 *  (fields เป็น Record เพื่อรองรับ dotted keys เช่น `resume_results.<opKey>`) */
async function ownedUpdateRun(run: WorkflowRunDoc, fields: Record<string, unknown>): Promise<boolean> {
  const coll = await getRunsCollection();
  const set: Record<string, unknown> = { ...fields, updated_at: new Date() };
  if (run.owner_id) {
    set.lease_expires_at = new Date(Date.now() + botworkerRuntime.claimLeaseMs); // renew = heartbeat
    const res = await coll.updateOne(
      {
        run_id: run.run_id,
        owner_id: botworkerRuntime.ownerId,
        fencing_token: run.fencing_token,
        status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] }, // ห้าม resurrect run ที่จบ/cancelled แล้ว
      },
      { $set: set }
    );
    return res.matchedCount === 1;
  }
  const res = await coll.updateOne({ run_id: run.run_id }, { $set: set });
  return res.matchedCount === 1;
}

/** acquire run ownership — waiting = parked (CAS ชนะ→flip running ทันที กัน resumer ซ้อน),
 *  running = เฉพาะ lease หมดหรือไม่มี owner (ห้าม same-owner re-entry — concurrent same-op = in_flight) */
/** heartbeat + ownership check ต่อ step ของ graph walk — CAS renew lease;
 *  false = เสีย ownership/run จบไปแล้ว → หยุดเดินทันที (กัน side effect ซ้ำหลัง reclaim) */
async function heartbeatRun(run: WorkflowRunDoc): Promise<boolean> {
  if (!run.owner_id) return true; // legacy run — ไม่มี ownership contract
  const coll = await getRunsCollection();
  const res = await coll.updateOne(
    {
      run_id: run.run_id,
      owner_id: botworkerRuntime.ownerId,
      fencing_token: run.fencing_token,
      status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] },
    },
    { $set: { lease_expires_at: new Date(Date.now() + botworkerRuntime.claimLeaseMs), updated_at: new Date() } }
  );
  return res.matchedCount === 1;
}

async function acquireRun(runId: string): Promise<WorkflowRunDoc | null> {
  const coll = await getRunsCollection();
  const now = new Date();
  return coll.findOneAndUpdate(
    {
      run_id: runId,
      status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] },
      $or: [
        { status: "waiting_for_reply" },   // parked — CAS ตัวแรก flip เป็น running ก่อนเดิน graph
        { status: "waiting_for_timer" },   // timer-parked — sweeper flip เหมือนกัน
        { lease_expires_at: { $lt: now } },
        { owner_id: { $exists: false } },
      ],
    },
    {
      $set: {
        status: "running",
        owner_id: botworkerRuntime.ownerId,
        lease_expires_at: new Date(now.getTime() + botworkerRuntime.claimLeaseMs),
        updated_at: now,
      },
      $inc: { fencing_token: 1 },
    },
    { returnDocument: "after" }
  );
}

/** acquire แพ้ → fresh-read แล้วจำแนกจริง — terminal/missing ห้ามโกหกเป็น in_flight
 *  result มี → committed outcome · running/waiting → owner อื่นกำลังทำ → in_flight
 *  terminal ไม่มี result / doc หาย → error recoverable:false (op ตาย — retry ไม่ช่วย) */
async function resolveUnacquiredRun(runId: string, workflowId?: string): Promise<EngineResult> {
  const coll = await getRunsCollection();
  const cur = await coll.findOne({ run_id: runId });
  if (cur?.result) {
    return { ...cur.result, run_id: cur.run_id, workflow_id: cur.workflow_id } as EngineResult;
  }
  if (cur && (cur.status === "running" || cur.status === "waiting_for_reply" || cur.status === "waiting_for_timer")) {
    return inFlightResult(runId, cur.workflow_id, "run in-flight (owned by another worker)");
  }
  return {
    status: "error",
    recoverable: false,
    detail: cur
      ? `run ${runId} is ${cur.status}${cur.outcome ? ` (${cur.outcome})` : ""} without committed result — terminal`
      : `run ${runId} doc missing — terminal`,
    delivered: [],
    run_id: runId,
    workflow_id: cur?.workflow_id ?? workflowId,
  };
}

/** cancel เฉพาะ run ที่ owner หาย/lease หมด — reader ห้าม kill run ที่ owner อื่นกำลังเดิน */
async function cancelIfAbandoned(run: WorkflowRunDoc, fields: Partial<WorkflowRunDoc>): Promise<boolean> {
  const coll = await getRunsCollection();
  const now = new Date();
  const res = await coll.updateOne(
    {
      run_id: run.run_id,
      status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] },
      $or: [{ owner_id: { $exists: false } }, { lease_expires_at: { $lt: now } }],
    },
    { $set: { ...fields, updated_at: new Date() } }
  );
  return res.matchedCount === 1;
}

// ─── ① Active Flow Resume ─────────────────────────────────

/**
 * หา run ที่กำลังรัน/รอ reply ของ conversation นี้
 * - ถ้า run รอ reply เกิน workflow_run_timeout_ms → cancel (outcome: timeout) → return null
 * - Admin รับแชทแล้ว → caller เรียก cancelActiveRuns ก่อน (ดู processMessage integration)
 */
export async function getActiveRun(conversationId: string): Promise<WorkflowRunDoc | null> {
  const coll = await getRunsCollection();
  const run = await coll.findOne({
    conversation_id: conversationId,
    status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] },
  });

  if (!run) return null;

  // Timeout check — flow รอ reply เกิน workflow_run_timeout_ms → cancel อัตโนมัติ
  const config = await getSystemConfig();
  const timeoutMs = config.workflow_run_timeout_ms || 1800000;
  const ageMs = Date.now() - run.updated_at.getTime();
  if (ageMs > timeoutMs) {
    // ⚡ fenced cancel — run ที่ owner อื่นยังครองอยู่ (lease active) ห้าม kill
    const cancelled = await cancelIfAbandoned(run, {
      status: "cancelled",
      outcome: "timeout",
      completed_at: new Date(),
      error: `run timed out after ${Math.floor(ageMs / 1000)}s (limit ${Math.floor(timeoutMs / 1000)}s)`,
    });
    if (!cancelled) return run; // owner อื่นครองอยู่ → คืน run ให้ caller ไป resume/acquire
    await logAdminEvent({
      action_type: "workflow.run_timeout",
      actor: "workflow-engine",
      conversation_id: conversationId,
      metadata: { run_id: run.run_id, workflow_id: run.workflow_id, age_ms: ageMs },
    });
    return null;
  }

  return run;
}

/** Cancel run ที่กำลังรัน/รอ reply ทั้งหมดของ conversation — ใช้ตอน admin รับแชท */
export async function cancelActiveRuns(conversationId: string, reason: string): Promise<number> {
  const coll = await getRunsCollection();
  const result = await coll.updateMany(
    {
      conversation_id: conversationId,
      status: { $in: ["running", "waiting_for_reply", "waiting_for_timer"] },
    },
    {
      $set: {
        status: "cancelled",
        outcome: "cancelled_by_admin",
        completed_at: new Date(),
        error: reason,
        updated_at: new Date(),
      },
    }
  );
  if (result.modifiedCount > 0) {
    await logAdminEvent({
      action_type: "workflow.run_cancelled",
      actor: "workflow-engine",
      conversation_id: conversationId,
      metadata: { reason, cancelled_count: result.modifiedCount },
    });
  }
  return result.modifiedCount;
}

// ─── ② Match + Run ─────────────────────────────────────────

/** เช็ค trigger_frequency — เคยรันจบแล้วไหม */
async function checkTriggerFrequency(workflow: WorkflowDoc, msg: EngineMessage): Promise<boolean> {
  if (workflow.trigger_frequency === "every_time") return true;

  const coll = await getRunsCollection();
  const completedFilter: Record<string, unknown> = {
    workflow_id: workflow.workflow_id,
    status: "completed",
  };
  if (workflow.trigger_frequency === "once_per_conversation") {
    completedFilter.conversation_id = msg.conversation_id;
  } else if (workflow.trigger_frequency === "once_per_customer") {
    // ไม่มี customer_id (เช่น test chat) → fallback เป็น per-conversation
    completedFilter.conversation_id = msg.conversation_id;
    if (msg.customer_id) completedFilter.customer_id = msg.customer_id;
  }
  const existing = await coll.findOne(completedFilter);
  return !existing; // ยังไม่เคยจบ → รันได้
}

/** แมทช์ trigger node ของ workflow กับข้อความ (substring เหมือน triggerService) */
function matchTriggerNode(node: WorkflowNode, text: string): boolean {
  const keywords = Array.isArray(node.config.keywords) ? (node.config.keywords as string[]) : [];
  if (keywords.length === 0) return false;
  const lower = text.toLowerCase();
  return keywords.some((k) => typeof k === "string" && k.trim().length > 0 && lower.includes(k.toLowerCase()));
}

/**
 * หา workflow ที่แมทช์ (enabled + published + shop/platform + keyword) แล้วรัน
 * หลาย flow ฮิตพร้อมกัน → เรียงตาม priority แล้ว created_at (listWorkflows sort แล้ว)
 */
export async function matchAndRun(msg: EngineMessage): Promise<EngineResult> {
  // ⚡ existing-operation recovery ก่อน eligibility gates — retry ต้องอ่านผลเดิมได้
  //   แม้ workflow ถูก disable/unpublish, frequency ครบ, หรือ global flag ปิดหลัง commit
  //   index audit: workflow_runs ไม่มี operation_key index (mongoClient.ensureIndexes
  //   มีเฉพาะ run_id/conversation_id+status/...) → compound filter ใช้ index prefix
  //   conversation_id แล้ว scan เฉพาะ runs ของ conv นั้นฝั่ง server — ไม่เพิ่ม index
  if (msg.operation_key) {
    const runsColl = await getRunsCollection();
    const prior = await runsColl.findOne({
      conversation_id: msg.conversation_id,
      operation_key: msg.operation_key,
    });
    if (prior) {
      // op เคยเริ่มแล้ว → คืน committed result / fenced acquire / in_flight (gate ไม่เกี่ยว)
      if (prior.result) {
        return { ...prior.result, run_id: prior.run_id, workflow_id: prior.workflow_id } as EngineResult;
      }
      const acquired = await acquireRun(prior.run_id);
      if (!acquired) {
        return resolveUnacquiredRun(prior.run_id, prior.workflow_id);
      }
      // เดินต่อด้วย workflow เดิมของ run — แม้ถูก disable หลัง commit (op ต้องจบตามที่เริ่ม)
      const wf = await workflowService.getWorkflow(acquired.workflow_id);
      if (!wf) {
        if (await failRun(acquired, "workflow deleted while run active")) { /* errored */ }
        return { status: "error", detail: "workflow not found", delivered: [], recoverable: false, run_id: acquired.run_id, workflow_id: acquired.workflow_id };
      }
      return runFlow(wf, acquired, msg);
    }
    // ไม่มี prior → op ใหม่ → ผ่าน config/frequency/keyword gates ปกติ
  }

  const config = await getSystemConfig();
  if (!config.workflow_enabled) {
    return { status: "no_match", detail: "workflow engine disabled", delivered: [] };
  }

  const workflows = await workflowService.listWorkflows({
    shopId: msg.config_shop_key, // shop_ids[] = config domain
    platform: msg.platform,
    enabledOnly: true,
    publishedOnly: true,
  });

  for (const wf of workflows) {
    const triggerNode = wf.nodes.find((n) => n.type === "trigger");
    if (!triggerNode) continue;
    // ⚡ canonical (Zaapi-import) trigger — message_received ยิงทุกข้อความ +
    //   account scope (bound shop_ids) + once flags (per-conv / per-open)
    //   legacy path: keyword match เท่านั้น (ไม่แตะ)
    if (wf.import?.source === "zaapi") {
      if (!(await canonicalTriggerMatches(triggerNode, msg, wf.workflow_id, wf.current_version_id))) continue;
    } else if (!matchTriggerNode(triggerNode, msg.text)) continue;

    // ผ่าน keyword → เช็ค trigger_frequency
    if (!(await checkTriggerFrequency(wf, msg))) continue;

    // ⚡ Part 1B — idempotent match/run: crash retry ด้วย operation_key เดิม
    //   run identity deterministic (op+wf) → concurrent same-key ได้ run เดียว
    //   run เดิมจบแล้ว (result) → คืนผลเดิม ไม่ re-run graph (ไม่ deliver/assign ซ้ำ)
    //   run เดิมยังไม่จบ → fenced reclaim เท่านั้น (active owner อื่น = in-flight ห้ามเดินซ้ำ)
    //   side effects ข้างใน (assign_ticket) dedupe ด้วย operation key ของตัวเอง
    if (msg.operation_key) {
      const runsColl = await getRunsCollection();
      const runId = opRunIdFor(msg.operation_key, wf.workflow_id);
      const prior = await runsColl.findOne({ run_id: runId });
      if (prior?.result) {
        return { ...prior.result, run_id: prior.run_id, workflow_id: wf.workflow_id } as EngineResult;
      }
      if (prior) {
        // ⚡ acquire = single-flight: running ต้อง lease หมด/ไม่มี owner เท่านั้น
        //   (same-owner concurrent ก็ห้าม — owner_id เดียวกันแยก caller ไม่ได้ → in_flight)
        //   waiting = parked → CAS serialize ผู้ครองคนถัดไป
        const acquired = await acquireRun(runId);
        if (!acquired) {
          return resolveUnacquiredRun(runId, wf.workflow_id);
        }
        return runFlow(wf, acquired, msg);
      }
      // ไม่มี run → deterministic insert (E11000 = concurrent same-op ชนะไปแล้ว)
      try {
        const run = await createRun(wf, msg, runId);
        return await runFlow(wf, run, msg);
      } catch (e) {
        if ((e as { code?: number }).code !== 11000) throw e;
        const p2 = await runsColl.findOne({ run_id: runId });
        if (p2?.result) {
          return { ...p2.result, run_id: p2.run_id, workflow_id: wf.workflow_id } as EngineResult;
        }
        return inFlightResult(runId, wf.workflow_id, "run in-flight (concurrent same-op caller)");
      }
    }

    // สร้าง run แล้วเริ่มเดิน graph
    const run = await createRun(wf, msg);
    return runFlow(wf, run, msg);
  }

  return { status: "no_match", detail: "no workflow matched", delivered: [] };
}

// ─── event dispatch — label_added / marketplace_* triggers ────────────────
// ⚡ ไม่ใช่ inbound message — callers:
//   label events: add_label/remove_label executor (workflow chain) + admin label ops
//   marketplace events: adapter host เมื่อ Shopee/Lazada webhook เข้า
//   msg.event_label / msg.review พา payload เข้า conditions
export async function matchAndRunEvent(msg: EngineMessage, eventKind: string): Promise<EngineResult> {
  const config = await getSystemConfig();
  if (!config.workflow_enabled) {
    return { status: "no_match", detail: "workflow engine disabled", delivered: [] };
  }
  const workflows = await workflowService.listWorkflows({
    shopId: msg.config_shop_key, platform: msg.platform,
    enabledOnly: true, publishedOnly: true,
  });
  for (const wf of workflows) {
    if (wf.import?.source !== "zaapi") continue; // event triggers = canonical เท่านั้น
    const triggerNode = wf.nodes.find((n) => n.type === "trigger");
    if (!triggerNode) continue;
    if (!(await canonicalEventMatches(triggerNode, eventKind, msg, wf.workflow_id, wf.current_version_id))) continue;
    const run = await createRun(wf, msg);
    return runFlow(wf, run, msg);
  }
  return { status: "no_match", detail: `no workflow matched event ${eventKind}`, delivered: [] };
}

async function createRun(workflow: WorkflowDoc, msg: EngineMessage, forcedRunId?: string): Promise<WorkflowRunDoc> {
  const coll = await getRunsCollection();
  const now = new Date();
  const runId = forcedRunId || genRunId();
  const run: WorkflowRunDoc = {
    // deterministic _id เมื่อ caller ส่ง op key → concurrent insert = E11000 (run เดียว)
    ...(forcedRunId ? { _id: forcedRunId } : {}),
    run_id: runId,
    workflow_id: workflow.workflow_id,
    workflow_version: workflow.version,
    conversation_id: msg.conversation_id,
    shop_id: msg.shop_id,
    config_shop_key: msg.config_shop_key, // freeze config identity ไว้กับ run
    platform: msg.platform,
    customer_id: msg.customer_id,
    status: "running",
    current_node_id: "",
    context: {},
    ...(msg.testSource ? { test_source: msg.testSource } : {}),
    ...(msg.operation_key ? { operation_key: msg.operation_key } : {}),
    // ⚡ run ownership — op-key callers ถือ lease บน run (กันสอง worker เดิน graph พร้อมกัน)
    ...(msg.operation_key
      ? {
          owner_id: botworkerRuntime.ownerId,
          fencing_token: 1,
          lease_expires_at: new Date(now.getTime() + botworkerRuntime.claimLeaseMs),
        }
      : {}),
    started_at: now,
    updated_at: now,
  };
  await coll.insertOne(run);
  return run;
}

// ─── Graph walking ─────────────────────────────────────────

function nextNodeIds(workflow: WorkflowDoc, nodeId: string, branch?: string): string[] {
  return workflow.edges
    .filter((e) => e.source_node_id === nodeId && (branch === undefined || e.branch === branch))
    .map((e) => e.target_node_id);
}

/** เดิน graph จาก current node — ทำ action/eval condition จนเจอ wait หรือจบ */
async function walkGraph(
  workflow: WorkflowDoc,
  run: WorkflowRunDoc,
  msg: EngineMessage,
  startNodeId: string,
  // ⚡ op ที่กำลัง execute — `result` (immutable snapshot) เขียนเฉพาะตอน
  //   execOpKey === run.operation_key (operation ที่สร้าง run) เท่านั้น;
  //   resume/timeout ผ่าน key อื่นหรือ undefined → ห้ามเขียนทับ result ของ initial op
  execOpKey?: string
): Promise<EngineResult> {
  const delivered: DeliveredMessage[] = [];
  const context: Record<string, unknown> = { ...run.context };
  let currentNodeId = startNodeId;
  let steps = 0;
  let handoff: { agentId: string | null; reason: string; state: Exclude<HandoffOutcomeState, "failed"> } | undefined;

  while (currentNodeId && steps < MAX_ENGINE_STEPS) {
    steps++;
    // ⚡ heartbeat ต่อ step — เสีย ownership (reclaim/lease หมด) → หยุดทันที
    //   ห้าม execute side effect ถัดไปบน run ที่ owner ใหม่กำลังเดิน
    if (!(await heartbeatRun(run))) {
      return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership mid-graph at step ${steps} (${currentNodeId})`);
    }
    const node = workflow.nodes.find((n) => n.node_id === currentNodeId);
    if (!node) {
      // Graph พัง — อ้าง node ที่ไม่มีอยู่
      if (!(await failRun(run, `node ${currentNodeId} not found in workflow`))) {
        return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
      }
      return { status: "error", detail: `node ${currentNodeId} not found`, delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
    }

    // ── trigger node → ไป node ถัดไปตาม edge ──
    if (node.type === "trigger") {
      const next = nextNodeIds(workflow, node.node_id);
      if (next.length === 0) {
        return await completeRun(workflow, run, context, delivered, "actioned", "trigger node has no outgoing edge — flow ends", undefined, execOpKey);
      }
      currentNodeId = next[0];
      continue;
    }

    // ── canonical chatbot (Zaapi action.chatbot) → park ให้ AI จัดการ ──
    //   AI owns conv จนกว่า escalate (escalateAiRun) หรือ timeout (timer_branch)
    //   ⚡ ต้องอยู่ก่อน generic action dispatch — park เป็น run-state ไม่ใช่ performAction
    if (node.type === "action" && node.subtype === "let_ai_respond" &&
        (node.config as { action?: { chatbot?: unknown } }).action?.chatbot) {
      const bot = (node.config as { action: { chatbot: { timeout?: { unit?: string; value?: number } } } }).action.chatbot;
      const unitMs = ({ seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as Record<string, number>)[String(bot?.timeout?.unit || "")];
      const tMs = unitMs ? Number(bot?.timeout?.value || 0) * unitMs : NaN;
      const isResumeOpB = !!execOpKey && execOpKey !== run.operation_key;
      const parkedB: EngineResult = {
        status: isResumeOpB ? "resumed" : "actioned",
        detail: `ai chatbot active — timeout ${Number.isNaN(tMs) ? "never" : new Date(Date.now() + tMs).toISOString()}`,
        delivered, run_id: run.run_id, workflow_id: workflow.workflow_id, ...(handoff ? { handoff } : {}),
      };
      const waitWriteB: Record<string, unknown> = {
        status: "waiting_for_timer", current_node_id: node.node_id,
        waiting_for: "timer", wait_node_id: node.node_id, context,
        timer_branch: "ai-chatbot-timeout", park_kind: "ai_bot",
        reply_branch: undefined, wait_buttons: undefined,
      };
      if (!Number.isNaN(tMs) && tMs > 0) waitWriteB.resume_at = new Date(Date.now() + tMs);
      if (!(await ownedUpdateRun(run, waitWriteB))) {
        return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before chatbot checkpoint at ${node.node_id}`);
      }
      return parkedB;
    }

    // ── canonical send_button_template → ส่งข้อความ+ปุ่ม (text fallback) แล้วรอ ──
    //   reply match button title → btn-template-condition-index-N
    //   reply ไม่ match → btn-template-none-selected; หมดเวลา → btn-template-expired
    if (node.type === "action" && node.subtype === "send_button_template" &&
        (node.config as { action?: { buttonTemplate?: unknown } }).action?.buttonTemplate) {
      const bt = (node.config as { action: { buttonTemplate: { title?: string; description?: string; buttons?: { title?: string }[]; expiresIn?: { unit?: string; value?: number } } } }).action.buttonTemplate;
      const buttons = Array.isArray(bt.buttons) ? bt.buttons : [];
      if (buttons.length === 0) {
        if (!(await failRun(run, `send_button_template ${node.node_id}: no buttons`))) {
          return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
        }
        return { status: "error", detail: "button template has no buttons", delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
      }
      const vars = await prepareTemplateVars(msg, context);
      const text = resolveTemplate([bt.title, bt.description, ...buttons.map((b, i) => `${i + 1}. ${b.title || ""}`)].filter(Boolean).join("\n"), vars);
      delivered.push({ text, source: "workflow.send_button_template", node_id: node.node_id });
      const unitMs = ({ seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as Record<string, number>)[String(bt?.expiresIn?.unit || "")];
      const btMs = unitMs ? Number(bt?.expiresIn?.value || 0) * unitMs : NaN;
      const isResumeOpT = !!execOpKey && execOpKey !== run.operation_key;
      const parkedT: EngineResult = {
        status: isResumeOpT ? "resumed" : "actioned",
        detail: `button template sent — waiting click (expires ${Number.isNaN(btMs) ? "never" : new Date(Date.now() + btMs).toISOString()})`,
        delivered, run_id: run.run_id, workflow_id: workflow.workflow_id, ...(handoff ? { handoff } : {}),
      };
      const waitWriteT: Record<string, unknown> = {
        status: "waiting_for_reply", current_node_id: node.node_id,
        waiting_for: "next_message", wait_node_id: node.node_id, context,
        wait_buttons: buttons.map((b) => String(b?.title || "")),
        reply_branch: "btn-template-none-selected", timer_branch: "btn-template-expired",
        park_kind: undefined,
      };
      if (!Number.isNaN(btMs) && btMs > 0) waitWriteT.resume_at = new Date(Date.now() + btMs);
      if (!(await ownedUpdateRun(run, waitWriteT))) {
        return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before button-template checkpoint at ${node.node_id}`);
      }
      return parkedT;
    }

    // ── action node → ทำ action → ไป node ถัดไป ──
    if (node.type === "action") {
      const actionResult = await performAction(workflow, run, node, msg, context, delivered);
      if (actionResult.handoff) handoff = actionResult.handoff;
      if (actionResult.stop) {
        // action สั่งจบ flow (close_ticket / assign แล้วจบ)
        return await completeRun(workflow, run, context, delivered, "actioned", `stopped at action ${node.subtype}`, handoff, execOpKey);
      }
      // ⚡ jump_to — action ตั้ง context._jump_target → กระโดดไป node นั้น (วนกลับได้)
      const jumpTarget = context._jump_target;
      if (typeof jumpTarget === "string" && jumpTarget) {
        delete context._jump_target;
        currentNodeId = jumpTarget;
        continue;
      }
      const next = nextNodeIds(workflow, node.node_id);
      if (next.length === 0) {
        return await completeRun(workflow, run, context, delivered, "actioned", `action ${node.subtype} done — flow ends`, handoff, execOpKey);
      }
      currentNodeId = next[0];
      continue;
    }

    // ── condition node → eval → ไปตาม branch ──
    // ⚡ Phase 1: branch เป็น generic string (รองรับ multi-branch + legacy true/false)
    if (node.type === "condition") {
      const condResult = await evalCondition(workflow, node, msg, context);
      if (condResult.error) {
        if (!(await failRun(run, `condition ${node.subtype} error: ${condResult.error}`))) {
          return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
        }
        return { status: "error", detail: condResult.error, delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
      }

      const branch = condResult.branch;
      const branchTargets = nextNodeIds(workflow, node.node_id, branch);

      if (branchTargets.length > 0) {
        currentNodeId = branchTargets[0];
        continue;
      }

      // ⚡ ไม่มี edge ของ branch ที่ match:
      //   - legacy "false" และไม่มี false edge → ใช้ false_branch_policy
      //   - multi-branch หรือ legacy "true" ไม่มี edge → จบ flow (graph ไม่สมบูรณ์)
      if (branch === "false") {
        return await handleFalseBranch(workflow, run, node, msg, context, delivered, execOpKey);
      }
      return await completeRun(workflow, run, context, delivered, "condition_false", `condition branch "${branch}" has no outgoing edge from ${node.node_id}`, undefined, execOpKey);
    }

    // ── delay node (canonical Zaapi) → park จนถึง resume_at; sweeper ปลุก ──
    if (node.type === "wait" && node.subtype === "delay") {
      const d = (node.config as { delay?: { unit?: string; value?: number } }).delay;
      const unitMs = ({ seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as Record<string, number>)[String(d?.unit || "")];
      const ms = unitMs ? Number(d?.value || 0) * unitMs : NaN;
      if (Number.isNaN(ms) || ms <= 0) {
        if (!(await failRun(run, `delay node ${node.node_id}: invalid delay config`))) {
          return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
        }
        return { status: "error", detail: "invalid delay config", delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
      }
      const resumeAt = new Date(Date.now() + ms);
      const isResumeOpD = !!execOpKey && execOpKey !== run.operation_key;
      const parkedResultD: EngineResult = {
        status: isResumeOpD ? "resumed" : "actioned",
        detail: `delay ${d?.value} ${d?.unit} — resume at ${resumeAt.toISOString()}`,
        delivered,
        run_id: run.run_id,
        workflow_id: workflow.workflow_id,
        ...(handoff ? { handoff } : {}),
      };
      const waitWriteD: Record<string, unknown> = {
        status: "waiting_for_timer",
        current_node_id: node.node_id,
        waiting_for: "timer",
        resume_at: resumeAt,
        wait_node_id: node.node_id,
        context,
      };
      if (run.operation_key && execOpKey === run.operation_key) {
        waitWriteD.result = { status: "actioned", detail: parkedResultD.detail, delivered, ...(handoff ? { handoff } : {}) };
      }
      if (isResumeOpD) waitWriteD[`resume_results.${execOpKey}`] = parkedResultD;
      if (!(await ownedUpdateRun(run, waitWriteD))) {
        return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before delay checkpoint at ${node.node_id}`);
      }
      return parkedResultD;
    }

    // ── canonical wfr (Zaapi waitForReply) → park รอ reply + expiry ──
    //   reply → reply_branch (wfr-success); resume_at หมด → timer_branch (wfr-no-respond)
    if (node.type === "wait" && node.subtype === "wait_for_reply" &&
        (node.config as { waitForReply?: unknown }).waitForReply) {
      const wfr = (node.config as { waitForReply: { expiresIn?: { unit?: string; value?: number } } }).waitForReply;
      const unitMs = ({ seconds: 1_000, minutes: 60_000, hours: 3_600_000, days: 86_400_000 } as Record<string, number>)[String(wfr?.expiresIn?.unit || "")];
      const expMs = unitMs ? Number(wfr?.expiresIn?.value || 0) * unitMs : NaN;
      const isResumeOpW = !!execOpKey && execOpKey !== run.operation_key;
      const parkedW: EngineResult = {
        status: isResumeOpW ? "resumed" : "actioned",
        detail: `wfr park at ${node.node_id} — expires ${Number.isNaN(expMs) ? "never" : new Date(Date.now() + expMs).toISOString()}`,
        delivered, run_id: run.run_id, workflow_id: workflow.workflow_id, ...(handoff ? { handoff } : {}),
      };
      const waitWriteW: Record<string, unknown> = {
        status: "waiting_for_reply", current_node_id: node.node_id,
        waiting_for: "next_message", wait_node_id: node.node_id, context,
        reply_branch: "wfr-success", timer_branch: "wfr-no-respond",
        wait_buttons: undefined, park_kind: undefined,
      };
      if (!Number.isNaN(expMs) && expMs > 0) waitWriteW.resume_at = new Date(Date.now() + expMs);
      if (!(await ownedUpdateRun(run, waitWriteW))) {
        return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before wfr checkpoint at ${node.node_id}`);
      }
      return parkedW;
    }

    // ── canonical randomizer → สุ่มตาม weight → randomizer-path-N ──
    if (node.type === "wait" && node.subtype === "randomizer") {
      const paths = ((node.config as { randomizer?: { paths?: { weight?: number }[] } }).randomizer?.paths) || [];
      const total = paths.reduce((s, p) => s + (Number(p?.weight) || 0), 0);
      if (paths.length === 0 || total <= 0) {
        if (!(await failRun(run, `randomizer ${node.node_id}: invalid paths`))) {
          return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
        }
        return { status: "error", detail: "invalid randomizer config", delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
      }
      let roll = Math.random() * total, pick = paths.length - 1;
      for (let i = 0; i < paths.length; i++) { roll -= Number(paths[i]?.weight) || 0; if (roll <= 0) { pick = i; break; } }
      const rTargets = nextNodeIds(workflow, node.node_id, `randomizer-path-${pick}`);
      if (rTargets.length === 0) {
        return await completeRun(workflow, run, context, delivered, "actioned", `randomizer path ${pick} has no edge — flow ends`, handoff, execOpKey);
      }
      currentNodeId = rTargets[0];
      continue;
    }

    // ── wait node → หยุด รอลูกค้าพิมพ์ต่อ ──
    if (node.type === "wait" && node.subtype === "wait_for_reply") {
      const now = new Date();
      // ⚡ Phase 2: ถ้ามี Phase 2 config → เก็บ wait state เพิ่ม (retry_count, started_at, node_id)
      const waitFields: Partial<WorkflowRunDoc> = isPhase2WaitConfig(node.config)
        ? {
            status: "waiting_for_reply",
            current_node_id: node.node_id,
            waiting_for: "next_message",
            context,
            wait_retry_count: 0,
            wait_started_at: now,
            wait_node_id: node.node_id,
          }
        : {
            // legacy — รอ reply เดียว + global timeout
            status: "waiting_for_reply",
            current_node_id: node.node_id,
            waiting_for: "next_message",
            context,
          };
      // ⚡ persist outcome เมื่อ park — atomic กับ state transition เดียวกัน:
      //   initial op → result (immutable snapshot); resume op → resume_results[execOpKey]
      //   (crash หลัง commit ก่อน wrapper write → retry คืนผลนี้ ไม่เดิน graph ซ้ำ)
      const isResumeOp = !!execOpKey && execOpKey !== run.operation_key;
      const parkedResult: EngineResult = {
        status: isResumeOp ? "resumed" : "actioned",
        detail: `waiting for reply at node ${node.node_id}`,
        delivered,
        run_id: run.run_id,
        workflow_id: workflow.workflow_id,
        ...(handoff ? { handoff } : {}),
      };
      const waitWrite: Record<string, unknown> = { ...waitFields };
      if (run.operation_key && execOpKey === run.operation_key) {
        waitWrite.result = { status: "actioned", detail: parkedResult.detail, delivered, ...(handoff ? { handoff } : {}) };
      }
      if (isResumeOp) waitWrite[`resume_results.${execOpKey}`] = parkedResult;
      if (!(await ownedUpdateRun(run, waitWrite))) {
        return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before wait checkpoint at ${node.node_id}`);
      }
      return parkedResult;
    }

    // unknown node type → จบ
    if (!(await failRun(run, `unknown node type ${node.type}/${node.subtype}`))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: `unknown node type ${node.type}`, delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
  }

  // เกิน MAX_ENGINE_STEPS — กัน infinite loop (jump_to วนไม่รู้จบ)
  if (!(await failRun(run, `exceeded ${MAX_ENGINE_STEPS} steps — possible jump_to loop`))) {
    return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
  }
  return { status: "error", detail: "max steps exceeded", delivered, recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
}

// ─── runFlow / resumeFlow ──────────────────────────────────

/** เริ่มเดิน graph จาก trigger node */
async function runFlow(workflow: WorkflowDoc, run: WorkflowRunDoc, msg: EngineMessage): Promise<EngineResult> {
  const triggerNode = workflow.nodes.find((n) => n.type === "trigger");
  if (!triggerNode) {
    if (!(await failRun(run, "workflow has no trigger node"))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "no trigger node", delivered: [], recoverable: false, run_id: run.run_id, workflow_id: workflow.workflow_id };
  }
  // เก็บข้อความตั้งต้นลง context
  const context = { ...run.context, initial_message: msg.text };
  if (!(await ownedUpdateRun(run, { context }))) {
    return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership before graph walk");
  }
  run.context = context;
  // ⚡ initial execution — execOpKey = run.operation_key → result snapshot เขียนได้
  return walkGraph(workflow, run, msg, triggerNode.node_id, run.operation_key);
}

/**
 * Resume flow จาก wait node — ลูกค้าพิมพ์ต่อ
 * ป้อนข้อความใหม่เข้า context.customer_reply แล้วเดินต่อจาก node ถัดไปของ wait
 *
 * ⚡ dedupe ด้วย msg.operation_key — crash หลัง resume commit ก่อน caller finalize
 *   → คืน resume_results[key] เดิม ไม่เดิน graph/deliver/assign ซ้ำ
 * ⚡ ownership: op-key callers ต้อง acquireRun (atomic CAS) ก่อนเดิน graph —
 *   read→execute→write เดิมเปิดให้สอง caller เดิน graph พร้อมกัน;
 *   resume_results write ก็ fenced (owner+fence ที่ acquire ได้)
 */
export async function resumeFlow(run: WorkflowRunDoc, msg: EngineMessage): Promise<EngineResult> {
  const opKey = msg.operation_key;
  if (!opKey) {
    // legacy callers (ไม่มี op key) — behavior เดิม
    return doResumeFlow(run, msg);
  }
  const coll = await getRunsCollection();
  // fresh read — caller snapshot อาจ stale (dedupe ต้องเช็กของล่าสุดเสมอ)
  // ⚡ ดูเฉพาะ resume_results[opKey] — run.result เป็นของ op ที่สร้าง run คนละ key ห้ามคืนแทน
  const fresh = await coll.findOne({ run_id: run.run_id });
  if (fresh?.resume_results?.[opKey]) return fresh.resume_results[opKey];
  // atomic acquire — waiting=parked ใครก็ครองได้ / running=เฉพาะ lease หมดหรือไม่มี owner
  const acquired = await acquireRun(run.run_id);
  if (!acquired) {
    const cur = await coll.findOne({ run_id: run.run_id });
    if (cur?.resume_results?.[opKey]) return cur.resume_results[opKey];
    if (cur && cur.status !== "running" && cur.status !== "waiting_for_reply") {
      // run จบไปแล้ว (completed/cancelled) — ข้อความไม่ถูก flow ใดกิน → non-error
      //   no_match: caller dispatch ต่อตามปกติ (error ไม่ใช่ "nothing to resume")
      return { status: "no_match", detail: `run ${run.run_id} is ${cur.status} — cannot resume`, delivered: [], run_id: run.run_id, workflow_id: cur.workflow_id };
    }
    return inFlightResult(run.run_id, cur?.workflow_id, "resume in-flight — run owned by another worker");
  }
  // ⚡ helpers เขียน resume_results[opKey] atomic กับ state commit เดียวกันทุก success
  //   path (wait-park/completeRun/handleFalseBranch/phase2 retry) — audit แล้วไม่มี
  //   path สำเร็จที่ขาด atomic write → ไม่มี wrapper post-write (ลด write + ไม่ซ่อน regression)
  return doResumeFlow(acquired, msg);
}

async function doResumeFlow(run: WorkflowRunDoc, msg: EngineMessage): Promise<EngineResult> {
  const workflow = await workflowService.getWorkflow(run.workflow_id);
  if (!workflow) {
    if (!(await failRun(run, "workflow deleted while run active"))) {
      return inFlightResult(run.run_id, run.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "workflow not found", delivered: [], recoverable: false, run_id: run.run_id };
  }

  // ป้อนข้อความใหม่เข้า context — fenced (caller ต้องครอง run จาก acquireRun)
  const context = { ...run.context, customer_reply: msg.text };
  if (!(await ownedUpdateRun(run, { status: "running", context, waiting_for: undefined }))) {
    return inFlightResult(run.run_id, run.workflow_id, "lost run ownership at resume start");
  }
  run.context = context;

  const waitNode = workflow.nodes.find((n) => n.node_id === run.current_node_id);
  // ⚡ canonical branch-aware resume — wfr (wait node) / button-template (action node):
  //   wait_buttons มี → match reply กับ button title → btn-template-condition-index-N
  //   (match ไม่ได้ → reply_branch = none-selected); wfr → reply_branch = wfr-success
  if (!waitNode || (!run.reply_branch && waitNode.type !== "wait") ||
      (run.reply_branch && waitNode.type !== "wait" && waitNode.type !== "action")) {
    // current_node_id ไม่ใช่ wait node (ข้อมูลพัง) → จบ run
    if (!(await failRun(run, `current node ${run.current_node_id} is not a wait node`))) {
      return inFlightResult(run.run_id, run.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "cannot resume — not at wait node", delivered: [], recoverable: false, run_id: run.run_id };
  }

  if (run.reply_branch) {
    let branch = run.reply_branch;
    if (Array.isArray(run.wait_buttons) && run.wait_buttons.length > 0) {
      const body = String(msg.text || "").trim().toLowerCase();
      const idx = run.wait_buttons.findIndex((t) => t && body === t.trim().toLowerCase());
      if (idx >= 0) branch = `btn-template-condition-index-${idx}`;
    }
    const next = nextNodeIds(workflow, waitNode.node_id, branch);
    if (next.length === 0) {
      return await completeRun(workflow, run, context, [], "actioned", `resume branch "${branch}" has no edge — flow ends`, undefined, msg.operation_key);
    }
    const r2 = await walkGraph(workflow, { ...run, context }, msg, next[0], msg.operation_key);
    if (r2.status === "actioned") return { ...r2, status: "resumed" };
    return r2;
  }

  // ⚡ Phase 2: ถ้า wait node มี Phase 2 config → validate answer_type → success/retry/exceeded
  if (isPhase2WaitConfig(waitNode.config)) {
    return resumePhase2Wait(workflow, run, waitNode, msg, context, msg.operation_key);
  }

  // legacy — เดินต่อจาก node ถัดไปของ wait
  const next = nextNodeIds(workflow, waitNode.node_id);
  if (next.length === 0) {
    return await completeRun(workflow, run, context, [], "actioned", "wait node has no outgoing edge — flow ends", undefined, msg.operation_key);
  }
  const result = await walkGraph(workflow, { ...run, context }, msg, next[0], msg.operation_key);
  if (result.status === "actioned") return { ...result, status: "resumed" };
  return result;
}

// ─── delay timer — park/resume (canonical Zaapi) ──────────

/**
 * ปลุก run ที่ park อยู่ที่ delay node — sweeper เรียกเมื่อ resume_at <= now
 * ⚡ ไม่ inject customer_reply (timer ไม่ใช่ข้อความใหม่) — advance ผ่าน delay
 *   node ไป edge ถัดไปเหมือน wait-resume เดิม; ownership ผ่าน acquireRun เดียวกัน
 */
export async function resumeTimerRun(run: WorkflowRunDoc, msg: EngineMessage): Promise<EngineResult> {
  const acquired = await acquireRun(run.run_id);
  if (!acquired) {
    return inFlightResult(run.run_id, run.workflow_id, "timer resume in-flight — run owned by another worker");
  }
  // belt: run อาจถูก wake ก่อน due (acquire ผ่าน status clause) — ยังไม่ถึงเวลา → re-park
  if ((acquired.status === "waiting_for_timer" || acquired.status === "waiting_for_reply") &&
      acquired.resume_at && acquired.resume_at.getTime() > Date.now()) {
    return { status: "in_flight", detail: "timer not due yet", delivered: [], run_id: acquired.run_id, workflow_id: acquired.workflow_id };
  }
  if (acquired.status !== "waiting_for_timer" && acquired.status !== "waiting_for_reply" && acquired.status !== "running") {
    return { status: "no_match", detail: `run ${run.run_id} is ${acquired.status} — cannot timer-resume`, delivered: [], run_id: run.run_id, workflow_id: acquired.workflow_id };
  }
  const workflow = await workflowService.getWorkflow(acquired.workflow_id);
  if (!workflow) {
    if (!(await failRun(acquired, "workflow deleted while timer parked"))) {
      return inFlightResult(acquired.run_id, acquired.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "workflow not found", delivered: [], recoverable: false, run_id: acquired.run_id, workflow_id: acquired.workflow_id };
  }
  const delayNode = workflow.nodes.find((n) => n.node_id === acquired.current_node_id);
  // ⚡ canonical parks: delay (wait) / wfr (wait) / ai-bot & button-template (action nodes)
  const parkOk = delayNode && (
    (delayNode.type === "wait" && (delayNode.subtype === "delay" || delayNode.subtype === "wait_for_reply")) ||
    (delayNode.type === "action" && (delayNode.subtype === "let_ai_respond" || delayNode.subtype === "send_button_template"))
  );
  if (!parkOk) {
    if (!(await failRun(acquired, `current node ${acquired.current_node_id} is not a timer-parked node`))) {
      return inFlightResult(acquired.run_id, acquired.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "cannot timer-resume — not at parked node", delivered: [], recoverable: false, run_id: acquired.run_id, workflow_id: acquired.workflow_id };
  }
  const context = acquired.context || {};
  if (!(await ownedUpdateRun(acquired, { status: "running", waiting_for: undefined, resume_at: undefined }))) {
    return inFlightResult(acquired.run_id, acquired.workflow_id, "lost run ownership at timer resume start");
  }
  // ⚡ timer_branch (canonical): wfr-no-respond / ai-chatbot-timeout / btn-template-expired
  const next = nextNodeIds(workflow, delayNode!.node_id, acquired.timer_branch);
  if (next.length === 0) {
    return await completeRun(workflow, acquired, context, [], "actioned", "delay node has no outgoing edge — flow ends", undefined, msg.operation_key);
  }
  const result = await walkGraph(workflow, { ...acquired, context }, msg, next[0], msg.operation_key);
  if (result.status === "actioned") return { ...result, status: "resumed" };
  return result;
}

/**
 * AI escalation — run ที่ park ให้ AI (let_ai_respond canonical) ถูกปลุกผ่าน
 *   branch "ai-chatbot-escalate" เมื่อ bot-worker ตัดสินว่า AI จัดการไม่ได้
 * ⚡ caller: bot-worker เมื่อ AI ส่งสัญญาณ escalate/handoff
 */
export async function escalateAiRun(conversationId: string, msg: EngineMessage): Promise<EngineResult> {
  const coll = await getRunsCollection();
  const run = await coll.findOne({ conversation_id: conversationId, status: "waiting_for_timer", park_kind: "ai_bot" } as never);
  if (!run) return { status: "no_match", detail: "no ai-parked run", delivered: [] };
  const acquired = await acquireRun(run.run_id);
  if (!acquired || acquired.park_kind !== "ai_bot") {
    return inFlightResult(run.run_id, run.workflow_id, "ai escalate in-flight");
  }
  const workflow = await workflowService.getWorkflow(acquired.workflow_id);
  if (!workflow) {
    if (!(await failRun(acquired, "workflow deleted while ai-parked"))) {
      return inFlightResult(acquired.run_id, acquired.workflow_id, "lost run ownership before failRun");
    }
    return { status: "error", detail: "workflow not found", delivered: [], recoverable: false, run_id: acquired.run_id };
  }
  const node = workflow.nodes.find((n) => n.node_id === acquired.current_node_id);
  const context = { ...(acquired.context || {}), ai_escalated: true };
  if (!(await ownedUpdateRun(acquired, { status: "running", waiting_for: undefined, resume_at: undefined, park_kind: undefined, context }))) {
    return inFlightResult(acquired.run_id, acquired.workflow_id, "lost run ownership at ai escalate");
  }
  const next = nextNodeIds(workflow, node?.node_id || "", "ai-chatbot-escalate");
  if (next.length === 0) {
    return await completeRun(workflow, acquired, context, [], "actioned", "ai escalate branch has no edge — flow ends", undefined, msg.operation_key);
  }
  const r = await walkGraph(workflow, { ...acquired, context }, msg, next[0], msg.operation_key);
  if (r.status === "actioned") return { ...r, status: "resumed" };
  return r;
}

/**
 * Sweeper — หา run ที่ delay ถึงเวลาแล้วปลุก (caller: bot-worker tick / cron)
 * durable: รอด restart เพราะ resume_at persist ใน run doc; run ที่ owner ตาย
 *   ถูก acquire ผ่าน parked-status clause เหมือน wfr
 * scope: pair-exact filter + cutoff เดียวกับ checkWaitTimeouts — timer run ของ
 *   disabled (platform,shop) ไม่ถูก scan; park ก่อน enable → settle cancelled
 */
export async function sweepDueTimerRuns(
  signal: AbortSignal | undefined, scope: BotworkerCycleScope,
  now = new Date(), limit = 50,
): Promise<{ due: number; resumed: number; errors: string[] }> {
  if (!scope.config.workflow_enabled) return { due: 0, resumed: 0, errors: [] };
  const coll = await getRunsCollection();
  const due = await coll.find(withScope({
    // canonical parks: delay/ai-bot = waiting_for_timer; wfr/button-template = waiting_for_reply + resume_at
    status: { $in: ["waiting_for_timer", "waiting_for_reply"] },
    resume_at: { $lte: now },
  }, scope), { sort: { resume_at: 1 }, limit }).toArray();

  // run ที่ park ก่อน pair enable cutoff → settle cancelled (ไม่ resume เข้า side effects)
  const pairCutoff = new Map<string, number>();
  for (const p of scope.pairs) pairCutoff.set(`${p.platform}/${p.shop_id}`, p.cutoff.getTime());

  const errors: string[] = [];
  let resumed = 0;
  for (const run of due) {
    if (signal?.aborted) break;
    const cutoff = pairCutoff.get(`${run.platform}/${run.shop_id}`);
    if (cutoff !== undefined && (run.updated_at?.getTime() ?? 0) <= cutoff) {
      await cancelIfAbandoned(run, {
        status: "cancelled",
        outcome: "error",
        completed_at: now,
        error: "timer parked before effective enable cutoff — settled without resume",
      });
      continue;
    }
    try {
      const msg: EngineMessage = {
        conversation_id: run.conversation_id,
        customer_id: run.customer_id,
        shop_id: run.shop_id,
        config_shop_key: run.config_shop_key,
        shopname: run.shopname,
        platform: run.platform,
        text: "",
        testSource: run.test_source,
        operation_key: `timer_${run.run_id}_${run.resume_at?.getTime() ?? 0}`,
      } as EngineMessage;
      const res = await resumeTimerRun(run, msg);
      if (res.status === "resumed" || res.status === "actioned") resumed++;
      else if (res.status === "error") errors.push(`${run.run_id}: ${res.detail}`);
    } catch (e) {
      errors.push(`${run.run_id}: ${(e as Error).message}`);
    }
  }
  return { due: due.length, resumed, errors };
}

// ─── Phase 9 — single inbound dispatch owner ──────────────

/** workflow stage ของ fixed inbound pipeline — bot-worker + Test Chat ใช้
 *  boundary เดียวกัน (ห้ามก๊อป precedence):
 *    ไม่มี active run  → matchAndRun
 *    resume no_match   → matchAndRun (run เดิมจบแล้ว — ข้อความยังไม่ถูก flow กิน)
 *    สถานะอื่น (รวม exit_to_bot / error recoverable=true) → คืนตามเดิม ห้าม
 *    match ซ้ำ — run เดิมอาจยังมี side effect; caller map ไป trigger/bot */
export async function runInboundWorkflowStage(msg: EngineMessage): Promise<EngineResult> {
  const config = await getSystemConfig();
  if (!config.workflow_enabled) {
    return { status: "no_match", detail: "workflow engine disabled", delivered: [] };
  }
  const activeRun = await getActiveRun(msg.conversation_id);
  if (activeRun) {
    // ⚡ delay timer park — inbound ไม่ปลุก timer (Zaapi: delay คงเวลาเดิม);
    //   run ยัง active → ไม่ spawn run ซ้ำ; sweeper ปลุกตอน resume_at ถึง
    if (activeRun.waiting_for === "timer") {
      return { status: "in_flight", detail: "run parked on delay timer — inbound does not resume timers", delivered: [], run_id: activeRun.run_id, workflow_id: activeRun.workflow_id };
    }
    const res = await resumeFlow(activeRun, msg);
    if (res.status !== "no_match") return res;
  }
  return matchAndRun(msg);
}

/** leaf side-effect/render ของแต่ละ caller — precedence อยู่ใน owner ตัวเดียว */
export interface InboundDispatchLeaves<R> {
  workflowHandled(res: EngineResult): R | Promise<R>;   // actioned | resumed — terminal
  workflowExitDrop(res: EngineResult): R | Promise<R>;  // terminal — ทิ้งข้อความ
  workflowError(res: EngineResult): R | Promise<R>;     // error recoverable:false — terminal
  workflowInFlight(res: EngineResult): R | Promise<R>;  // non-terminal — stop (ห้าม finalize)
  triggerMatched(trigger: TriggerDoc): R | Promise<R>;  // trigger ตรง — caller รัน action
  botFallback(): R | Promise<R>;                        // ไม่มี trigger — caller เรียก bot
}

/** Phase 9 — fixed order: active resume → new match → trigger → bot.
 *  หนึ่ง inbound = หนึ่ง terminal outcome; branch บน typed status/recoverable
 *  เท่านั้น (ห้าม parse reason string); workflow_priority ไม่มีผลแล้ว */
export async function runInboundDispatch<R>(
  msg: EngineMessage,
  triggerText: string,
  leaves: InboundDispatchLeaves<R>,
): Promise<R> {
  const res = await runInboundWorkflowStage(msg);
  if (res.status === "in_flight") return leaves.workflowInFlight(res);
  if (res.status === "error" && res.recoverable === false) return leaves.workflowError(res);
  if (res.status === "actioned" || res.status === "resumed") return leaves.workflowHandled(res);
  if (res.status === "exit_drop") return leaves.workflowExitDrop(res);
  // no_match | exit_to_bot | error recoverable=true → trigger → bot
  const trigger = await matchTrigger(triggerText, {
    shopId: msg.config_shop_key,
    platform: msg.platform,
  });
  if (trigger) return leaves.triggerMatched(trigger);
  return leaves.botFallback();
}

// ─── Phase 2 — wait_for_reply resume with retry/timeout ──

/** validate คำตอบตาม answer_type */
export function validateWaitAnswer(text: string, cfg: WaitForReplyConfig): boolean {
  const t = text.trim();
  if (!t) return false;
  switch (cfg.answer_type) {
    case "any":
      return true; // อะไรก็ได้
    case "number": {
      // ต้องเป็นตัวเลข (อนุญาตจุดทศนิยม + จุลภาคไทย)
      return /^[0-9]+([.,][0-9]+)?$/.test(t.replace(/\s/g, ""));
    }
    case "custom_keywords": {
      const kws = (cfg.custom_keywords || []).map((k) => k.toLowerCase().trim()).filter(Boolean);
      if (kws.length === 0) return true; // ไม่กำหนด keyword → อะไรก็ได้
      const lower = t.toLowerCase();
      return kws.some((k) => lower.includes(k));
    }
    default:
      return true;
  }
}

/** resume Phase 2 wait — validate answer → success / retry / retry_exceeded */
async function resumePhase2Wait(
  workflow: WorkflowDoc,
  run: WorkflowRunDoc,
  waitNode: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>,
  execOpKey?: string
): Promise<EngineResult> {
  const cfg = waitNode.config as unknown as WaitForReplyConfig;
  const maxRetries = Math.max(0, Number(cfg.max_retries ?? 3));
  const currentRetry = Number(run.wait_retry_count || 0);
  const delivered: DeliveredMessage[] = [];

  // validate คำตอบ
  const isValid = validateWaitAnswer(msg.text, cfg);

  if (isValid) {
    // ✅ ผ่าน → branch "success" → เดินต่อ
    const next = nextNodeIds(workflow, waitNode.node_id, WAIT_BRANCH.SUCCESS);
    // ล้าง wait state
    if (!(await ownedUpdateRun(run, {
      wait_retry_count: 0,
      wait_started_at: undefined,
      wait_node_id: undefined,
    }))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership clearing wait state");
    }
    if (next.length === 0) {
      // ไม่มี success edge → ใช้ edge เดี่ยว (legacy compat) หรือจบ
      const fallback = nextNodeIds(workflow, waitNode.node_id);
      if (fallback.length === 0) {
        return await completeRun(workflow, run, context, delivered, "actioned", "wait success but no outgoing edge — flow ends", undefined, execOpKey);
      }
      const result = await walkGraph(workflow, { ...run, context }, msg, fallback[0], execOpKey);
      if (result.status === "actioned") return { ...result, status: "resumed" };
      return result;
    }
    const result = await walkGraph(workflow, { ...run, context }, msg, next[0], execOpKey);
    if (result.status === "actioned") return { ...result, status: "resumed" };
    return result;
  }

  // ❌ ไม่ผ่าน → เช็ค retry
  if (currentRetry < maxRetries) {
    // ยังเหลือ retry → ส่ง retry_message + คง waiting_for_reply
    const retryText = (typeof cfg.retry_message === "string" && cfg.retry_message.trim())
      ? cfg.retry_message
      : DEFAULT_STAY_RETRY_MESSAGE;
    delivered.push({ text: retryText, source: "workflow.wait_retry", node_id: waitNode.node_id });
    // ⚡ committed outcome → resume_results[execOpKey] ใน write เดียวกัน (atomic)
    const retryResult: EngineResult = {
      status: "resumed",
      detail: `wait retry ${currentRetry + 1}/${maxRetries} — answer invalid, asking again`,
      delivered,
      run_id: run.run_id,
      workflow_id: workflow.workflow_id,
    };
    if (!(await ownedUpdateRun(run, {
      status: "waiting_for_reply",
      waiting_for: "next_message",
      wait_retry_count: currentRetry + 1,
      wait_started_at: new Date(), // reset timeout clock
      context,
      ...(execOpKey ? { [`resume_results.${execOpKey}`]: retryResult } : {}),
    }))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at wait retry");
    }
    await logAdminEvent({
      action_type: "workflow.wait_retry",
      actor: "workflow-engine",
      conversation_id: run.conversation_id,
      metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, retry_count: currentRetry + 1, max_retries: maxRetries },
    });
    return retryResult;
  }

  // ❌ retry ครบแล้ว → branch "retry_exceeded"
  if (!(await ownedUpdateRun(run, {
    wait_retry_count: 0,
    wait_started_at: undefined,
    wait_node_id: undefined,
  }))) {
    return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at retry_exceeded");
  }
  const exceededNext = nextNodeIds(workflow, waitNode.node_id, WAIT_BRANCH.RETRY_EXCEEDED);
  if (exceededNext.length > 0) {
    const result = await walkGraph(workflow, { ...run, context }, msg, exceededNext[0], execOpKey);
    if (result.status === "actioned") return { ...result, status: "resumed" };
    return result;
  }
  // ไม่มี retry_exceeded edge → จบ flow
  return await completeRun(workflow, run, context, delivered, "retry_exceeded", `wait retry exceeded ${maxRetries} — no retry_exceeded edge, flow ends`, undefined, execOpKey);
}

// ─── false_branch_policy ───────────────────────────────────

async function handleFalseBranch(
  workflow: WorkflowDoc,
  run: WorkflowRunDoc,
  node: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>,
  delivered: DeliveredMessage[],
  execOpKey?: string
): Promise<EngineResult> {
  const policy = workflow.false_branch_policy || "exit_to_bot";
  // ⚡ resume exec → outcome เก็บที่ resume_results[execOpKey] atomic กับ state write เดียวกัน
  const isResumeOp = !!execOpKey && execOpKey !== run.operation_key;

  if (policy === "exit_to_bot") {
    // cancel flow → ข้อความนี้ไป trigger/bot (caller ทำต่อ)
    const detail = `condition ${node.subtype} false → exit_to_bot (message goes to trigger/bot)`;
    const res: EngineResult = { status: "exit_to_bot", detail, delivered, run_id: run.run_id, workflow_id: workflow.workflow_id };
    if (!(await ownedUpdateRun(run, {
      status: "cancelled",
      outcome: "condition_false",
      completed_at: new Date(),
      context,
      ...(run.operation_key && execOpKey === run.operation_key ? { result: { status: "exit_to_bot", detail, delivered } } : {}),
      ...(isResumeOp ? { [`resume_results.${execOpKey}`]: res } : {}),
    }))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at exit_to_bot");
    }
    return res;
  }

  if (policy === "exit_drop") {
    // cancel flow → ทิ้งข้อความ (บังคับให้ลูกค้าพิมพ์ใหม่)
    const detail = `condition ${node.subtype} false → exit_drop`;
    const res: EngineResult = { status: "exit_drop", detail, delivered, run_id: run.run_id, workflow_id: workflow.workflow_id };
    if (!(await ownedUpdateRun(run, {
      status: "cancelled",
      outcome: "condition_false",
      completed_at: new Date(),
      context,
      ...(run.operation_key && execOpKey === run.operation_key ? { result: { status: "exit_drop", detail, delivered } } : {}),
      ...(isResumeOp ? { [`resume_results.${execOpKey}`]: res } : {}),
    }))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at exit_drop");
    }
    return res;
  }

  // stay_retry — ส่ง fixed msg → กลับ wait_for_reply
  const retryText =
    (typeof node.config.retry_message === "string" && node.config.retry_message.trim().length > 0
      ? node.config.retry_message
      : DEFAULT_STAY_RETRY_MESSAGE);
  delivered.push({ text: retryText, source: "workflow.stay_retry", node_id: node.node_id });
  const waitNode = workflow.nodes.find((n) => n.type === "wait" && n.subtype === "wait_for_reply");
  if (!waitNode) {
    // ไม่มี wait node ใน flow → fallback จบ flow แบบ condition_false
    const detail = "stay_retry but no wait node in flow → exit_to_bot";
    const res: EngineResult = { status: "exit_to_bot", detail, delivered, run_id: run.run_id, workflow_id: workflow.workflow_id };
    if (!(await ownedUpdateRun(run, {
      status: "cancelled",
      outcome: "condition_false",
      completed_at: new Date(),
      context,
      ...(run.operation_key && execOpKey === run.operation_key ? { result: { status: "exit_to_bot", detail, delivered } } : {}),
      ...(isResumeOp ? { [`resume_results.${execOpKey}`]: res } : {}),
    }))) {
      return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at stay_retry fallback");
    }
    return res;
  }
  const stayDetail = `condition false → stay_retry (back to wait ${waitNode.node_id})`;
  // resume exec → status ที่ persist/return เป็น "resumed" (caller mapping เดิมกลายเป็น no-op)
  const res: EngineResult = {
    status: isResumeOp ? "resumed" : "actioned",
    detail: stayDetail, delivered, run_id: run.run_id, workflow_id: workflow.workflow_id,
  };
  if (!(await ownedUpdateRun(run, {
    status: "waiting_for_reply",
    current_node_id: waitNode.node_id,
    waiting_for: "next_message",
    context,
    ...(run.operation_key && execOpKey === run.operation_key ? { result: { status: "actioned", detail: stayDetail, delivered } } : {}),
    ...(isResumeOp ? { [`resume_results.${execOpKey}`]: res } : {}),
  }))) {
    return inFlightResult(run.run_id, workflow.workflow_id, "lost run ownership at stay_retry wait");
  }
  return res;
}

// ─── Run lifecycle helpers ─────────────────────────────────

async function completeRun(
  workflow: WorkflowDoc,
  run: WorkflowRunDoc,
  context: Record<string, unknown>,
  delivered: DeliveredMessage[],
  outcome: "actioned" | "condition_false" | "retry_exceeded" | "no_reply",
  detail: string,
  handoff?: { agentId: string | null; reason: string; state: Exclude<HandoffOutcomeState, "failed"> },
  execOpKey?: string
): Promise<EngineResult> {
  // ⚡ resume exec → outcome persist atomic ใน state write เดียวกัน (crash window ปิด);
  //   status normalize เป็น "resumed" ที่นี่ → stored === returned (caller mapping no-op)
  const isResumeOp = !!execOpKey && execOpKey !== run.operation_key;
  const res: EngineResult = {
    status: isResumeOp ? "resumed" : "actioned",
    detail,
    delivered,
    run_id: run.run_id,
    workflow_id: workflow.workflow_id,
    handoff,
  };
  // ⚡ fenced — stale worker ที่เสีย ownership ห้ามเขียน result/complete ทับ owner ใหม่
  const ok = await ownedUpdateRun(run, {
    status: "completed",
    outcome,
    completed_at: new Date(),
    context,
    // ⚡ Part 1B — result = immutable snapshot ของ initial op เท่านั้น (execOpKey === run.operation_key);
    //   resume/timeout ห้ามทับ — ผล resume อยู่ใน resume_results[opKey]
    ...(run.operation_key && execOpKey === run.operation_key
      ? { result: { status: "actioned", detail, delivered, ...(handoff ? { handoff } : {}) } }
      : {}),
    ...(isResumeOp ? { [`resume_results.${execOpKey}`]: res } : {}),
  });
  if (!ok) {
    return inFlightResult(run.run_id, workflow.workflow_id, `lost run ownership before completion (${detail})`);
  }
  await logAdminEvent({
    action_type: "workflow.run_completed",
    actor: "workflow-engine",
    conversation_id: run.conversation_id,
    metadata: {
      run_id: run.run_id,
      workflow_id: workflow.workflow_id,
      outcome,
      delivered_count: delivered.length,
    },
  });
  return res;
}

/** fenced — stale owner ห้าม error ทับ run ของ owner ใหม่; false = เสีย ownership */
async function failRun(run: WorkflowRunDoc, error: string): Promise<boolean> {
  const ok = await ownedUpdateRun(run, {
    status: "errored",
    outcome: "error",
    completed_at: new Date(),
    error,
  });
  if (!ok) return false;
  await logAdminEvent({
    action_type: "workflow.run_errored",
    actor: "workflow-engine",
    conversation_id: run.conversation_id,
    metadata: { run_id: run.run_id, workflow_id: run.workflow_id, error },
  });
  return true;
}

// ─── Condition evaluation ──────────────────────────────────
// ⚡ Phase 1: คืน branch: string แทน value: boolean
//   - multi-branch message_content → คืน branch_id ที่ match หรือ fallback_branch_id
//   - legacy binary (conversation_status, business_hours, ...) → คืน "true" / "false"
//   walkGraph ใช้ branch นี้หา edge แบบ generic (edge.branch === branch)

async function evalCondition(
  workflow: WorkflowDoc,
  node: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>
): Promise<{ branch: string; error?: string }> {
  try {
    // ⚡ canonical (Zaapi-import) conditions[] — evaluator แยก owner ใน
    //   workflowCanonicalEval.ts; branch = condition-index-i / no-match
    if (hasCanonicalConditions(node.config)) {
      return await evalCanonicalConditions(node, msg, workflow.workflow_id, workflow.current_version_id);
    }

    // ⚡ multi-branch message_content (Zaapi pattern)
    if (node.subtype === "message_content" && isMultiBranchCondition(node.config)) {
      return evalMultiBranchCondition(node, msg, context);
    }

    // legacy binary conditions → คืน "true" / "false"
    const value = await evalLegacyCondition(node, msg, context);
    return { branch: value ? "true" : "false" };
  } catch (err) {
    return { branch: "false", error: (err as Error).message };
  }
}

/** multi-branch message_content — ไล่แต่ละ branch ตามลำดับ คืน branch_id แรกที่ match */
export function evalMultiBranchCondition(
  node: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>
): { branch: string; error?: string } {
  // type guard อีกครั้งเพื่อ narrow type ภายใน function
  if (!isMultiBranchCondition(node.config)) {
    return { branch: "false", error: "config is not multi-branch" };
  }
  const cfg = node.config;
  // เลือก source ของข้อความ — default = customer_reply (ตอน resume) → initial_message → msg.text
  const source = cfg.source === "initial_message" ? "initial_message" : "customer_reply";
  const latestText = String(
    source === "initial_message"
      ? (context.initial_message || msg.text || "")
      : (context.customer_reply || context.initial_message || msg.text || "")
  );
  const lower = latestText.toLowerCase();

  for (const b of cfg.branches) {
    if (matchBranch(lower, b)) return { branch: b.branch_id };
  }
  return { branch: cfg.fallback_branch_id };
}

/** match keyword ตาม match_type */
export function matchBranch(lowerText: string, b: ConditionBranch): boolean {
  const kws = (b.keywords || []).map((k) => String(k).toLowerCase()).filter(Boolean);
  if (kws.length === 0) return false;
  if (b.match_type === "contains_all") return kws.every((k) => lowerText.includes(k));
  if (b.match_type === "equals") return lowerText === kws[0];
  return kws.some((k) => lowerText.includes(k)); // contains_any (default)
}

/** legacy binary condition — คืน boolean (true/false) */
export async function evalLegacyCondition(
  node: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>
): Promise<boolean> {
  switch (node.subtype) {
    case "message_content": {
      // legacy binary: config = { mode, text }
      const latestText = String(context.customer_reply || context.initial_message || msg.text || "");
      const mode = String(node.config.mode || "contains");
      const text = String(node.config.text || "").toLowerCase();
      const lower = latestText.toLowerCase();
      if (mode === "equals") return lower === text;
      if (mode === "not_contains") return !lower.includes(text);
      return lower.includes(text); // contains (default)
    }

    case "conversation_status": {
      const wantStatus = String(node.config.status || "open");
      if (msg.testSource) {
        // ⚡ botworker parallel — อ่านสถานะจาก test store ไม่ใช่ conversations จริง
        const meta = await testStatusConversationService.getTestStatus(msg.conversation_id, msg.testSource as TestSource);
        const st = meta?.status || "bot";
        const isOpen = st !== "closed" && st !== "resolved";
        return wantStatus === "open" ? isOpen : !isOpen;
      }
      // status อ่านจาก status_conversation เท่านั้น
      //   raw conv.status เป็น dump field ("open" เสมอ) ห้ามใช้ตัดสิน
      const meta = await statusConversationService.getMeta(msg.conversation_id);
      const st = meta?.status || "bot";
      const isOpen = st !== "closed" && st !== "resolved";
      return wantStatus === "open" ? isOpen : !isOpen;
    }

    case "business_hours": {
      const startHour = Number(node.config.start_hour ?? 9);
      const endHour = Number(node.config.end_hour ?? 18);
      const timezone = String(node.config.timezone || "Asia/Bangkok");
      const now = new Date();
      const hourStr = now.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: timezone });
      const hour = parseInt(hourStr, 10);
      if (startHour <= endHour) return hour >= startHour && hour < endHour;
      return hour >= startHour || hour < endHour;
    }

    case "new_vs_returning": {
      if (!msg.customer_id) return true;
      const customer = await getCustomer(msg.platform, msg.customer_id);
      if (!customer || !customer.last_active_at) return true;
      return false;
    }

    case "assignee": {
      const wantAdmin = node.config.admin_id ? String(node.config.admin_id) : null;
      if (msg.testSource) {
        // ⚡ botworker parallel — อ่าน assigned_to จาก test store
        const meta = await testStatusConversationService.getTestStatus(msg.conversation_id, msg.testSource as TestSource);
        if (wantAdmin) return meta?.assigned_to === wantAdmin;
        return !!meta?.assigned_to;
      }
      // ownership อ่านจาก status_conversation เท่านั้น
      //   raw conv.assigned_to เป็น dump field (ถูก sellcenter ทับได้) ห้ามใช้ตัดสิน
      const meta = await statusConversationService.getMeta(msg.conversation_id);
      if (wantAdmin) return meta?.assigned_to === wantAdmin;
      return !!meta?.assigned_to;
    }

    default:
      return false;
  }
}

// ─── Action execution ──────────────────────────────────────

// ─── Phase 4 — Template variable preparation ──────────────
// ⚡ ดึงข้อมูล customer/conversation ครั้งเดียว รวมเป็น vars dict
//    ส่งต่อให้ resolveTemplate (pure function ไม่ยิง DB)
//    ถ้าไม่มีข้อมูล → var เป็น undefined → resolveTemplate แทนด้วยค่าว่าง

async function prepareTemplateVars(
  msg: EngineMessage,
  context: Record<string, unknown>
): Promise<TemplateVars> {
  const vars: TemplateVars = {
    // จาก context (มีอยู่แล้ว — ไม่ต้อง query)
    botAnswer: typeof context.bot_answer === "string" ? context.bot_answer : undefined,
    customerReply: typeof context.customer_reply === "string" ? context.customer_reply : undefined,
    initialMessage: typeof context.initial_message === "string" ? context.initial_message : undefined,
    // จาก msg
    conversationId: msg.conversation_id,
    shopId: msg.shop_id,
    platform: msg.platform,
    integrationName: msg.platform, // alias
  };

  // ดึง customer name + shop name ครั้งเดียว (parallel)
  try {
    const [conv, customer] = await Promise.all([
      getConversation(msg.conversation_id),
      msg.customer_id ? getCustomer(msg.platform, msg.customer_id) : Promise.resolve(null),
    ]);

    if (conv) {
      vars.shopName = conv.shop_name;
      // to_name เป็น customer display name ใน conversation
      if (!vars.customerName && conv.to_name) {
        vars.customerName = conv.to_name;
      }
    }
    if (customer && customer.name) {
      vars.customerName = customer.name;
    }
  } catch {
    // ถ้า query ไม่ได้ → vars ที่ไม่มีค่าจะถูกแทนด้วยค่าว่างใน resolveTemplate
  }

  return vars;
}

async function performAction(
  workflow: WorkflowDoc,
  run: WorkflowRunDoc,
  node: WorkflowNode,
  msg: EngineMessage,
  context: Record<string, unknown>,
  delivered: DeliveredMessage[]
): Promise<{ stop?: boolean; handoff?: { agentId: string | null; reason: string; state: Exclude<HandoffOutcomeState, "failed"> } }> {
  const cfg = node.config || {};

  switch (node.subtype) {
    case "send_message": {
      // ⚡ canonical (Zaapi) — action.message{type:text|image,text,variables}
      //   text → resolve {{var}} แล้ว deliver; image/video → delivery pipeline
      //   ยังรองรับ text เท่านั้น → error (fail-closed, publish blocker)
      const zmsg = (cfg.action as { message?: { type?: string; text?: string; imageUrl?: string; videoUrl?: string } } | undefined)?.message;
      if (zmsg && typeof zmsg === "object") {
        const ztype = String(zmsg.type || "text");
        if (ztype !== "text" && ztype !== "image") {
          throw new Error(`send_message node ${node.node_id}: type "${zmsg.type}" ยังไม่รองรับ — delivery pipeline รับ text/image เท่านั้น`);
        }
        const vars = await prepareTemplateVars(msg, context);
        if (ztype === "image") {
          const imageUrl = resolveTemplate(String(zmsg.imageUrl || ""), vars);
          if (!imageUrl) throw new Error(`send_message node ${node.node_id}: image type แต่ไม่มี imageUrl — fail closed`);
          delivered.push({ text: resolveTemplate(String(zmsg.text || ""), vars), image_url: imageUrl, source: "workflow.send_message", node_id: node.node_id });
          return {};
        }
        const rawText = String(zmsg.text || "");
        if (rawText) {
          const resolved = resolveTemplate(rawText, vars);
          delivered.push({ text: resolved, source: "workflow.send_message", node_id: node.node_id });
        }
        return {};
      }
      // ⚡ Phase 4: resolve {{variable}} ก่อนส่ง
      const rawText = String(cfg.text || "");
      if (rawText) {
        const vars = await prepareTemplateVars(msg, context);
        const resolved = resolveTemplate(rawText, vars);
        delivered.push({ text: resolved, source: "workflow.send_message", node_id: node.node_id });
      }
      return {};
    }

    case "let_ai_respond": {
      // เรียกบอทตอบ → คำตอบเก็บใน context.bot_answer → ส่งต่อลูกค้า
      // ⚡ planner หลักการ: หลัง let_ai_respond → fixed follow-up ทำได้ทันทีเพราะ bot_answer อยู่ใน context
      const conv = await getConversation(msg.conversation_id);
      // ⚡ resolved shopname (scope ctx) ก่อน — conv.shop_name หายบ่อย (~97% docs)
      const shopName = msg.shopname ?? (conv?.shop_name || undefined);
      const history = msg.history || (msg.testSource === "botworker"
        // ⚡ botworker parallel — ใช้ grouped history เดียวกับ worker (merge botworker_messages)
        ? await getGroupedHistoryForBot({
            conversationId: msg.conversation_id,
            platform: msg.platform,
            maxTurns: 10,
            includeSandboxAdmin: true,
            excludeMessageIds: msg.exclude_message_ids,
          })
        : await getHistoryForBot({
            conversationId: msg.conversation_id,
            platform: msg.platform,
            maxMessages: 10,
          }));
      const promptPrefix = typeof cfg.prompt === "string" && cfg.prompt.trim().length > 0 ? cfg.prompt.trim() + "\n" : "";
      // ⚡ Phase 1A multimodal — ส่ง URL รูป/วิดีโอให้ bot ด้วย (ถ้าลูกค้าส่งมา)
      //    ใช้ msg.images ที่ worker ส่งมาตรงๆ (EngineMessage ไม่มี raw_payload → toBotImages ใช้ไม่ได้)
      const wfBotImages = msg.images && msg.images.length > 0 ? msg.images : toBotImages(msg);
      const botResp = await callBot({
        platform: msg.platform,
        message: promptPrefix + msg.text,
        messageId: msg.message_id,
        shopId: msg.shop_id,
        shopName,
        history,
        ...(wfBotImages.length > 0 ? { images: wfBotImages } : {}),
        // ⚡ botworker parallel — handoff จากบอทต้องเขียน test store ไม่ใช่ของจริง
        ...(msg.testSource ? { conversationId: msg.conversation_id, simulate: true, testSource: msg.testSource } : {}),
        // ⚡ claim/era cancellation — queued call ออกก่อน fetch, in-flight abort ตาม signal
        ...(msg.signal ? { signal: msg.signal } : {}),
      });
      if (msg.testSource === "botworker") await applyBotTags(msg.conversation_id, botResp);
      context.bot_answer = botResp.answer;
      context.bot_source = botResp.source;
      context.bot_model = botResp.model;
      context.bot_products = botResp.products;
      context.bot_handoff_required = botResp.handoff_required === true;
      context.bot_handoff_reason = botResp.handoff_reason;
      if (botResp.answer && !botResp.handoff_required) {
        delivered.push({ text: botResp.answer, source: "workflow.let_ai_respond", node_id: node.node_id,
          products: botResp.products, request_id: botResp.request_id, chat_engine: botResp.chat_engine });
      }
      return {};
    }

    case "assign_ticket": {
      // จ่ายงาน — ระบุ admin_id → assign ตรง / ไม่ระบุ → handoffService (คนเดิม → round-robin)
      const reason = String(cfg.reason || `workflow ${workflow.name}`);

      // ⚡ canonical (Zaapi chat_assign) — action.assignment: bound users → pool,
      //   team → all admins, cursor ต่อ node, OOH/last-handler flags
      if (hasCanonicalAssignment(cfg)) {
        const pick = await pickCanonicalAssignee(
          node, msg, workflow.workflow_id, workflow.current_version_id);
        if ("error" in pick) throw new Error(`assign_ticket node ${node.node_id}: ${pick.error}`);
        if ("skip" in pick) {
          await logAdminEvent({
            action_type: "workflow.assign_ticket",
            actor: "workflow-engine",
            conversation_id: msg.conversation_id,
            metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, skipped: pick.skip },
          });
          return {}; // all OOH → ไม่ assign เดิน flow ต่อ
        }
        if (!pick.pick) {
          return { handoff: { agentId: null, reason, state: "queued" } };
        }
        if (msg.testSource) {
          const src = msg.testSource as TestSource;
          const meta = await testStatusConversationService.getTestStatus(msg.conversation_id, src);
          const ok = await testStatusConversationService.manualTestAssign(
            msg.conversation_id, src, pick.pick, meta?.assigned_to,
            src === "botworker" ? "open" : "handoff");
          if (!ok) {
            if (!meta?.assigned_to) return {};
            return { handoff: { agentId: meta.assigned_to, reason: `${reason} (conflict — already assigned)`, state: "assigned" } };
          }
          return { handoff: { agentId: pick.pick, reason, state: "assigned" } };
        }
        const outcome = await handoffService.handoffToAdmin({
          conversationId: msg.conversation_id,
          shopId: msg.config_shop_key,
          platform: msg.platform,
          reason,
          targetAdminId: pick.pick,
          actor: "workflow-engine",
        });
        if (outcome.state === "failed") return {};
        await logAdminEvent({
          action_type: "workflow.assign_ticket",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, assigned_to: outcome.assigned_to, mode: pick.mode, outcome_state: outcome.state },
        });
        return { handoff: { agentId: outcome.assigned_to, reason, state: outcome.state } };
      }

      const wantAdmin = cfg.admin_id ? String(cfg.admin_id) : null;

      // ⚡ botworker parallel — เขียน test_status_conversation[testSource] เท่านั้น
      if (msg.testSource) {
        const src = msg.testSource as TestSource;
        if (wantAdmin) {
          const meta = await testStatusConversationService.getTestStatus(msg.conversation_id, src);
          const ok = await testStatusConversationService.manualTestAssign(
            msg.conversation_id, src, wantAdmin, meta?.assigned_to,
            src === "botworker" ? "open" : "handoff"
          );
          if (!ok) {
            // CAS แพ้ — owner จริงคือ meta.assigned_to (persisted); ไม่มี owner = assign ไม่สำเร็จ
            if (!meta?.assigned_to) return {};
            return { handoff: { agentId: meta.assigned_to, reason: `${reason} (conflict — already assigned)`, state: "assigned" } };
          }
        } else {
          const result = await handoffService.handoffToAdminTest({
            conversationId: msg.conversation_id,
            shopId: msg.config_shop_key, // assignment pool = config domain
            platform: msg.platform,
            reason,
            source: src,
            assignedStatus: src === "botworker" ? "open" : "handoff",
            // ⚡ Part 1B — assign ซ้ำกันได้ด้วย op key: crash retry คืนผลเดิมไม่จ่ายคิวซ้ำ
            ...(msg.operation_key ? { operationKey: `${msg.operation_key}:assign:${node.node_id}` } : {}),
          });
          if (src === "botworker") {
            await logBotworkerEvent({
              conversation_id: msg.conversation_id, type: "workflow", actor: "workflow-engine",
              shop_id: msg.shop_id, platform: msg.platform,
              metadata: { action: "assign_ticket", run_id: run.run_id, workflow_id: workflow.workflow_id, assigned_to: result.assignedTo, mode: "auto" },
            });
          }
          // failed/in-flight → ไม่ surface handoff (กัน downstream finalize เป็น handed_off)
          if (result.in_flight) return {};
          return { handoff: { agentId: result.assignedTo, reason, state: result.assignedTo ? "assigned" : "queued" } };
        }
        if (src === "botworker") {
          await logBotworkerEvent({
            conversation_id: msg.conversation_id, type: "workflow", actor: "workflow-engine",
            shop_id: msg.shop_id, platform: msg.platform,
            metadata: { action: "assign_ticket", run_id: run.run_id, workflow_id: workflow.workflow_id, assigned_to: wantAdmin, direct: true },
          });
        }
        return { handoff: { agentId: wantAdmin, reason, state: "assigned" } };
      }

      // ⚡ Phase 2B.2 — direct assign ผ่าน typed owner เดียวกัน (persisted-outcome)
      //   CAS แพ้ → converge คืน persisted winner (ไม่ใช่ stale meta)
      if (wantAdmin) {
        const outcome = await handoffService.handoffToAdmin({
          conversationId: msg.conversation_id,
          shopId: msg.config_shop_key,
          platform: msg.platform,
          reason,
          targetAdminId: wantAdmin,
          actor: "workflow-engine",
        });
        if (outcome.state === "failed") return {};
        await logAdminEvent({
          action_type: "workflow.assign_ticket",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, assigned_to: outcome.assigned_to, direct: true, outcome_state: outcome.state },
        });
        return { handoff: { agentId: outcome.assigned_to, reason, state: outcome.state } };
      }

      // auto — ใช้ handoffService (คนเดิม → last-reply → round-robin)
      // ⚡ Phase 2B.2 — typed outcome: agentId มาจาก persisted state เท่านั้น
      //   failed → ไม่ surface handoff + ไม่เขียน success audit (bot ไม่ lock — ไม่มี durable state)
      const outcome = await handoffService.handoffToAdmin({
        conversationId: msg.conversation_id,
        shopId: msg.config_shop_key,
        platform: msg.platform,
        reason,
      });
      if (outcome.state === "failed") return {};
      await logAdminEvent({
        action_type: "workflow.assign_ticket",
        actor: "workflow-engine",
        conversation_id: msg.conversation_id,
        metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, assigned_to: outcome.assigned_to, mode: "auto", outcome_state: outcome.state },
      });
      return { handoff: { agentId: outcome.assigned_to, reason, state: outcome.state } };
    }

    case "add_label": {
      // ⚡ canonical (Zaapi add_label) — action.label.labelIds strip → bindings
      //   → bound local labels; unresolved → fail closed (throw)
      if (cfg.action && typeof (cfg.action as { label?: unknown }).label === "object") {
        const bound = await boundLocalIds(
          workflow.workflow_id, workflow.current_version_id, node.node_id, "action.label.labelIds", "label");
        if (bound.length === 0) {
          throw new Error(`add_label node ${node.node_id}: ไม่มี bound labels — resolve bindings ก่อน`);
        }
        if (msg.testSource) {
          await testStatusConversationService.addTestLabels(msg.conversation_id, msg.testSource as TestSource, bound);
          await dispatchLabelAddedEvents(msg, bound, run.run_id);
          return {};
        }
        const coll = await getCollection<{ labels?: string[] }>(COLLECTIONS.conversations);
        await coll.updateOne(
          { conversation_id: msg.conversation_id },
          { $addToSet: { labels: { $each: bound } }, $set: { updated_at: new Date() } }
        );
        await logAdminEvent({
          action_type: "workflow.add_label",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, labels: bound, canonical: true },
        });
        await dispatchLabelAddedEvents(msg, bound, run.run_id);
        return {};
      }

      // ⚡ Phase 3: รองรับทั้ง legacy { label: string } และ { label_ids: string[] }
      const labelsToAdd: string[] = [];

      if (isPhase3AddLabelConfig(cfg)) {
        // Phase 3 — label_ids array
        for (const lid of cfg.label_ids) {
          const trimmed = String(lid || "").trim();
          if (trimmed) labelsToAdd.push(trimmed);
        }
      } else {
        // legacy — single label string
        const label = String(cfg.label || "").trim();
        if (label) labelsToAdd.push(label);
      }

      if (labelsToAdd.length > 0) {
        if (msg.testSource) {
          // ⚡ botworker parallel — labels ลง test doc ไม่ใช่ conversations จริง
          await testStatusConversationService.addTestLabels(msg.conversation_id, msg.testSource as TestSource, labelsToAdd);
          if (msg.testSource === "botworker") {
            await logBotworkerEvent({
              conversation_id: msg.conversation_id, type: "workflow", actor: "workflow-engine",
              shop_id: msg.shop_id, platform: msg.platform,
              metadata: { action: "add_label", run_id: run.run_id, workflow_id: workflow.workflow_id, labels: labelsToAdd },
            });
          }
          return {};
        }
        const coll = await getCollection<{ labels?: string[] }>(COLLECTIONS.conversations);
        // $addToSet แต่ละ label — ใช้ $each ทีเดียว (atomic)
        await coll.updateOne(
          { conversation_id: msg.conversation_id },
          { $addToSet: { labels: { $each: labelsToAdd } }, $set: { updated_at: new Date() } }
        );
        await logAdminEvent({
          action_type: "workflow.add_label",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, labels: labelsToAdd },
        });
      }
      return {};
    }

    case "remove_label": {
      // ⚡ canonical (Zaapi remove_label) — action.label.labelIds → bound labels → $pull
      if (cfg.action && typeof (cfg.action as { label?: unknown }).label === "object") {
        const bound = await boundLocalIds(
          workflow.workflow_id, workflow.current_version_id, node.node_id, "action.label.labelIds", "label");
        if (bound.length === 0) {
          throw new Error(`remove_label node ${node.node_id}: ไม่มี bound labels — resolve bindings ก่อน`);
        }
        if (msg.testSource) {
          await testStatusConversationService.removeTestLabels(msg.conversation_id, msg.testSource as TestSource, bound);
          return {};
        }
        const coll = await getCollection<{ labels?: string[] }>(COLLECTIONS.conversations);
        await coll.updateOne(
          { conversation_id: msg.conversation_id },
          { $pull: { labels: { $in: bound } }, $set: { updated_at: new Date() } }
        );
        await logAdminEvent({
          action_type: "workflow.remove_label",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, labels: bound },
        });
        return {};
      }
      throw new Error(`remove_label node ${node.node_id}: legacy remove_label config ไม่รองรับ`);
    }

    case "close_ticket": {
      if (msg.testSource) {
        // ⚡ botworker parallel — ปิดใน test store + close_history ของ test doc
        const src = msg.testSource as TestSource;
        await testStatusConversationService.closeTestConversation(msg.conversation_id, src, "workflow-engine");
        await testStatusConversationService.pushTestCloseHistory(msg.conversation_id, src, {
          closed_at: new Date(),
          closed_by: "workflow-engine",
          reason: String(cfg.reason || `workflow ${workflow.name}`),
          category: String(cfg.category || "other"),
          resolution: String(cfg.resolution || "workflow auto-close"),
          note: cfg.note ? String(cfg.note) : undefined,
        });
        if (src === "botworker") {
          await logBotworkerEvent({
            conversation_id: msg.conversation_id, type: "workflow", actor: "workflow-engine",
            shop_id: msg.shop_id, platform: msg.platform,
            metadata: { action: "close_ticket", run_id: run.run_id, workflow_id: workflow.workflow_id, reason: cfg.reason },
          });
        }
        return { stop: true };
      }
      // ปิดแชท — ใช้ conversationService.closeConversation (มี close_history + audit ในตัว)
      const closed = await closeConversation({
        conversationId: msg.conversation_id,
        closedBy: "workflow-engine",
        reason: String(cfg.reason || `workflow ${workflow.name}`),
        category: (String(cfg.category || "other") as ProblemCategory),
        resolution: String(cfg.resolution || "workflow auto-close"),
        note: cfg.note ? String(cfg.note) : undefined,
      });
      if (!closed) return {}; // test chat ไม่มี conv → ข้ามเงียบๆ (ไม่ fail flow)
      return { stop: true };
    }

    case "add_note": {
      // เพิ่ม note — เก็บใน admin_logs (audit trail)
      const text = String(cfg.text || "");
      if (text) {
        if (msg.testSource === "botworker") {
          // ⚡ botworker parallel — note เป็น event ใน botworker_events ไม่ใช่ admin_logs
          await logBotworkerEvent({
            conversation_id: msg.conversation_id, type: "workflow", actor: "workflow-engine",
            shop_id: msg.shop_id, platform: msg.platform,
            metadata: { action: "add_note", run_id: run.run_id, workflow_id: workflow.workflow_id, note: text },
          });
          return {};
        }
        await logAdminEvent({
          action_type: "workflow.add_note",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, workflow_id: workflow.workflow_id, note: text },
        });
      }
      return {};
    }

    case "send_http": {
      // webhook out — 🔒 SSRF guard ผ่าน isSafeFetchUrl เหมือน systemConfigService
      const url = String(cfg.url || "");
      const method = String(cfg.method || "POST").toUpperCase();
      if (!url) return {};
      const safe = isSafeFetchUrl(url);
      if (!safe.ok) {
        await logAdminEvent({
          action_type: "workflow.send_http_blocked",
          actor: "workflow-engine",
          conversation_id: msg.conversation_id,
          metadata: { run_id: run.run_id, url, reason: safe.reason },
        });
        return {}; // URL ไม่ปลอดภัย → ข้าม action (ไม่ fail flow ทั้งอัน)
      }
      try {
        const resp = await fetch(url, {
          method: method as "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
          headers: { "Content-Type": "application/json" },
          body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(cfg.body ?? {}),
          signal: AbortSignal.timeout(5000),
        });
        context[`http_${node.node_id}_status`] = resp.status;
      } catch (err) {
        context[`http_${node.node_id}_error`] = (err as Error).message;
      }
      return {};
    }

    case "jump_to": {
      // ⚡ canonical (Zaapi action.jumpTo) — target = synthesized edge ตามปกติ;
      //   นับ jump ต่อ node (maxJumps กัน loop) — เกิน → จบ flow
      const zj = (cfg.action as { jumpTo?: { maxJumps?: number } } | undefined)?.jumpTo;
      if (zj) {
        const key = `_jumps_${node.node_id}`;
        const n = Number(context[key] || 0) + 1;
        context[key] = n;
        const maxJ = Number(zj.maxJumps ?? 3);
        if (n > maxJ) return { stop: true }; // เกิน maxJumps → จบ (fail-closed กัน infinite loop)
        return {}; // edge carrier พาไป target อยู่แล้ว
      }
      // วนกลับ — เปลี่ยน node ถัดไปเป็น target (walkGraph รับ via context hack ด้านล่าง)
      // ⚠️ จริงๆ jump ทำงานใน walkGraph ผ่าน edge ปกติ — jump_to ใช้วิธี set context flag
      const target = String(cfg.target_node_id || "");
      const maxJumps = Number(cfg.max_jumps ?? 3);
      const jumps = Number(context._jumps || 0) + 1;
      context._jumps = jumps;
      if (jumps > maxJumps || !target || !workflow.nodes.some((n) => n.node_id === target)) {
        return {}; // เกิน max_jumps หรือ target ไม่มี → ไป node ถัดไปตาม edge ปกติ
      }
      context._jump_target = target;
      return {};
    }

    case "unassign_ticket": {
      // ⚡ canonical (Zaapi chat_unassign) — เอา assignee ออก status เดิม
      if (msg.testSource) {
        await testStatusConversationService.unassignTestConversation(msg.conversation_id, msg.testSource as TestSource);
        if (msg.testSource === "botworker") {
          await logBotworkerEvent({
            conversation_id: msg.conversation_id,
            type: "workflow",
            actor: "workflow-engine",
            shop_id: msg.shop_id,
            platform: msg.platform,
            metadata: { action: "unassign_ticket", assigned_to: null, run_id: run.run_id, workflow_id: workflow.workflow_id },
          });
        }
      } else {
        const meta = await statusConversationService.getMeta(msg.conversation_id);
        await statusConversationService.updateStatus(msg.conversation_id, meta?.status || "open", null, "workflow-engine");
      }
      return {};
    }

    case "set_ticket_field": {
      // ⚡ canonical (Zaapi action.setTicketField) — ticketFieldId → binding → local field
      const stf = (cfg.action as { setTicketField?: { value?: unknown } } | undefined)?.setTicketField;
      if (!stf) return {}; // legacy/no canonical config → nothing to set
      const ids = await boundLocalIds(workflow.workflow_id, workflow.current_version_id, node.node_id, "action.setTicketField.ticketFieldId", "ticket_field");
      if (ids.length === 0) throw new Error(`set_ticket_field node ${node.node_id}: ticketFieldId binding unresolved — fail closed`);
      const convColl = await getCollection<{ conversation_id: string }>(COLLECTIONS.conversations);
      await convColl.updateOne({ conversation_id: msg.conversation_id } as never,
        { $set: { [`ticket_fields.${ids[0]}`]: stf.value } } as never, { upsert: true } as never);
      return {};
    }

    // ⚡ marketplace / review actions — adapter boundary:
    //   send จริงต้องมี marketplace adapter (Shopee/Lazada API) — inject ผ่าน setMarketplaceAdapter
    //   ไม่มี adapter → throw (fail-closed = run errored, readiness gate เห็น)
    case "send_marketplace_order_card":
    case "reply_to_review":
    case "mark_review_as_follow_up":
    case "add_note_to_review": {
      if (!marketplaceAdapter) {
        throw new Error(`${node.subtype} node ${node.node_id}: marketplace adapter not configured — fail closed`);
      }
      await marketplaceAdapter({ kind: node.subtype, node, msg, config: cfg.action as Record<string, unknown>, run });
      return {};
    }

    default:
      return {};
  }
}

// ─── label_added dispatch — workflow ติด label → fire label_added flows ──
// ⚡ Zaapi cross-flow chains (flows 10-14 ติด label → review flows ยิงต่อ)
//   hop cap กัน loop: label flow ติด label ที่ trigger ตัวเองอีก
async function dispatchLabelAddedEvents(msg: EngineMessage, labels: string[], fromRunId: string): Promise<void> {
  const depth = Number((msg as { _label_event_depth?: number })._label_event_depth || 0);
  if (depth >= 3) return; // hop cap — label chain ลึกสุด 3 flows
  for (const label of labels) {
    try {
      await matchAndRunEvent({ ...msg, event_label: label, _label_event_depth: depth + 1 } as EngineMessage, "label_added");
    } catch (err) {
      await logAdminEvent({
        action_type: "workflow.label_event_error",
        actor: "workflow-engine",
        conversation_id: msg.conversation_id,
        metadata: { from_run_id: fromRunId, label, error: (err as Error).message },
      });
    }
  }
}

// ─── marketplace adapter — injectable boundary สำหรับ marketplace actions ──
//   host (bot-worker/API route) inject ตัวจริงตอน marketplace integration พร้อม
export type MarketplaceActionCall = (args: {
  kind: string; node: WorkflowNode; msg: EngineMessage;
  config: Record<string, unknown> | undefined; run: WorkflowRunDoc;
}) => Promise<void>;
let marketplaceAdapter: MarketplaceActionCall | null = null;
export function setMarketplaceAdapter(fn: MarketplaceActionCall | null): void {
  marketplaceAdapter = fn;
}

// ─── Phase 2 — Background timeout checker ─────────────────
// ⚡ เรียกจาก bot-worker loop (ทุก cycle) เช็ค run ที่รอเกิน per-node timeout
//    → branch "no_reply" หรือ จบ flow ถ้าไม่มี no_reply edge
//    ใช้ index { status: 1 } และ { updated_at: -1 } ที่มีอยู่แล้ว
//    query: status=waiting_for_reply + wait_started_at มี + wait_started_at < now - timeout
//    ⚠️ race-safe: ใช้ $set status=running ก่อนเดิน graph (เหมือน resumeFlow)

export async function checkWaitTimeouts(signal: AbortSignal | undefined, scope: BotworkerCycleScope): Promise<number> {
  // ⚡ Phase 2D — config จาก cycle-scope snapshot (ห้าม re-read ภายใน pass)
  const config = scope.config;
  if (!config.workflow_enabled) return 0;

  const coll = await getRunsCollection();
  const now = new Date();

  // หา run ที่รอเกิน per-node timeout — ใช้ wait_started_at (Phase 2)
  // ถ้าไม่มี wait_started_at (legacy) → ใช้ updated_at แทน + global workflow_run_timeout_ms
  const globalTimeoutMs = config.workflow_run_timeout_ms || 1800000;

  // query run ที่ status=waiting_for_reply และมี wait_started_at
  // ⚡ Phase 2D — scope filter: timeout-resume เป็น bot-invoking path เช่นกัน —
  //   parked run ของ disabled (platform,shop) ไม่ถูก scan/acquire เลย
  const candidates = await coll.find(withScope({
    status: "waiting_for_reply",
    wait_started_at: { $exists: true, $type: "date" },
  }, scope)).toArray();

  // ⚡ per-pair effective cutoff — run ที่ park ก่อน enable ครบสามชั้น
  //   ต้องไม่ resume เข้า provider work: settle cancelled (abandoned เท่านั้น —
  //   owner อื่น lease active ทิ้งไว้ให้หมด lease แล้วรอบหน้า settle)
  const pairCutoff = new Map<string, number>();
  for (const p of scope.pairs) pairCutoff.set(`${p.platform}/${p.shop_id}`, p.cutoff.getTime());

  let processed = 0;
  for (const run of candidates) {
    // ⚡ abort boundary เดียวของ loop — era abort → หยุด ไม่แตะ candidate ถัดไป
    //   (zero acquire/write/provider สำหรับ candidate ที่ยังไม่ถึง)
    if (signal?.aborted) break;
    if (!run.wait_started_at) continue;
    const cutoff = pairCutoff.get(`${run.platform}/${run.shop_id}`);
    if (cutoff !== undefined && run.wait_started_at.getTime() <= cutoff) {
      await cancelIfAbandoned(run, {
        status: "cancelled",
        outcome: "error",
        completed_at: now,
        error: "wait_started_at before effective enable cutoff — settled without resume",
      });
      continue;
    }
    const ageMs = now.getTime() - run.wait_started_at.getTime();

    // หา wait node เพื่ออ่าน per-node timeout_ms
    const workflow = await workflowService.getWorkflow(run.workflow_id);
    // ⚡ abort ระหว่าง lookup await — boundary เดียวที่ async gap;
    //   ห้ามเขียน cancellation/cancelIfAbandoned หลัง era ตาย
    if (signal?.aborted) break;
    if (!workflow) {
      // workflow ถูกลบ → cancel run (เฉพาะ abandoned — owner อื่น lease active ห้าม kill)
      await cancelIfAbandoned(run, { status: "cancelled", outcome: "cancelled_by_admin", completed_at: now, error: "workflow deleted" });
      continue;
    }
    const waitNode = workflow.nodes.find((n) => n.node_id === run.current_node_id && n.type === "wait");
    if (!waitNode || !isPhase2WaitConfig(waitNode.config)) continue;

    const cfg = waitNode.config as unknown as WaitForReplyConfig;
    const perNodeTimeout = Math.max(1000, Number(cfg.timeout_ms || 0));
    if (ageMs < perNodeTimeout) continue; // ยังไม่เกิน timeout

    // เกิน timeout → branch "no_reply" — processed นับเฉพาะ run ที่จัดการจริง
    //   (walked/terminalized); aborted/acquire-miss → false → ไม่นับ
    try {
      if (await processWaitTimeout(workflow, run, signal)) processed++;
    } catch (err) {
      // เหลือเฉพาะ write failure ที่ owner จับไม่ได้ (acquire/restore/failRun CAS)
      //   — terminal transition อยู่ใน processWaitTimeout เท่านั้น ห้าม failRun
      //   ด้วย stale snapshot ที่นี่ (CAS miss → run ค้าง running)
      console.error(`[workflowEngine] wait timeout processing failed for run ${run.run_id}:`, err);
    }
  }

  // legacy run (ไม่มี wait_started_at) → ใช้ getActiveRun ที่มีอยู่แล้วเช็ค global timeout
  // (getActiveRun ถูกเรียกตอน message เข้า ไม่ต้องเช็คตรงนี้)

  if (processed > 0) {
    await logAdminEvent({
      action_type: "workflow.wait_no_reply",
      actor: "workflow-engine",
      metadata: { processed, checked: candidates.length },
    });
  }
  return processed;
}

/** ประมวลผล wait timeout — branch "no_reply" หรือ จบ flow
 *  คืน true = run ถูกจัดการจริง (walked/terminalized), false = skipped/aborted */
async function processWaitTimeout(workflow: WorkflowDoc, run: WorkflowRunDoc, signal?: AbortSignal): Promise<boolean> {
  // ⚡ abort ก่อน acquire — zero writes (pre-aborted ไม่แตะ candidate เลย)
  if (signal?.aborted) return false;

  // acquire ownership ก่อน (waiting=parked → CAS flip running / running=expired เท่านั้น)
  const acquired = await acquireRun(run.run_id);
  if (!acquired) return false; // owner อื่น active → skip

  // ⚡ era-abort rollback — run ถูก flip เป็น running แล้ว ต้องคืน parked wait state
  //   ด้วย fenced write ของ owner ปัจจุบัน (acquired snapshot — CAS owner+token)
  //   CAS miss = owner ใหม่ reclaim ไปแล้ว → ห้ามเขียนทับ
  //   (timeout scanner เห็นเฉพาะ waiting_for_reply → ทิ้ง running ไว้ = run หายไปตลอด)
  const restoreWaitPark = () => ownedUpdateRun(acquired, {
    status: "waiting_for_reply",
    waiting_for: run.waiting_for ?? "next_message",
    current_node_id: run.current_node_id,
    wait_retry_count: run.wait_retry_count ?? 0,
    wait_started_at: run.wait_started_at,
    wait_node_id: run.wait_node_id,
  });

  try {
    // abort ตั้งแต่ก่อนเดิน → rollback ทันที (ยังไม่ได้ล้าง wait fields)
    if (signal?.aborted) { await restoreWaitPark(); return false; }

    // ทำเครื่องหมายว่ากำลังประมวลผล (race-safe — กัน resume ซ้อน)
    if (!(await ownedUpdateRun(acquired, { status: "running", waiting_for: undefined }))) return false;

    const waitNode = workflow.nodes.find((n) => n.node_id === run.current_node_id);
    if (!waitNode) {
      // CAS miss = เสีย fencing แล้ว → ไม่นับเป็น handled
      return await failRun(acquired, "wait node not found during timeout processing");
    }

    const noReplyNext = nextNodeIds(workflow, waitNode.node_id, WAIT_BRANCH.NO_REPLY);
    const delivered: DeliveredMessage[] = [];

    // ล้าง wait state
    if (!(await ownedUpdateRun(acquired, {
      wait_retry_count: 0,
      wait_started_at: undefined,
      wait_node_id: undefined,
    }))) return false;

    if (noReplyNext.length > 0) {
      // เดินตาม no_reply branch
      const dummyMsg: EngineMessage = {
        message_id: `timeout_${run.run_id}`,
        conversation_id: run.conversation_id,
        shop_id: run.shop_id,
        // legacy run (ก่อน field) → shop_id — semantics เดิมของ `?? msg.shop_id`
        config_shop_key: run.config_shop_key ?? run.shop_id,
        platform: run.platform,
        customer_id: run.customer_id,
        text: "",
        // ⚡ propagate sandbox source — run ของ botworker ต้องเขียน test store เท่านั้น
        ...(run.test_source ? { testSource: run.test_source } : {}),
        // ⚡ era/cancellation signal — resumed let_ai_respond ออก queue เมื่อ shutdown
        ...(signal ? { signal } : {}),
      };
      await walkGraph(workflow, { ...acquired, context: { ...acquired.context, customer_reply: "" } }, dummyMsg, noReplyNext[0]);
    } else {
      // ไม่มี no_reply edge → จบ flow ด้วย outcome=no_reply
      await completeRun(workflow, acquired, acquired.context, delivered, "no_reply", `wait timeout (${run.wait_started_at?.toISOString()}) — no no_reply edge, flow ends`);
    }
    return true;
  } catch (err) {
    // era abort กลางเดิน → คืน parked wait state (fenced — acquired owner/token)
    //   ห้าม terminalize — next-era timeout scan retry ได้โดยไม่ reply ซ้ำ
    if (signal?.aborted) { await restoreWaitPark(); return false; }
    // ⚡ real error หลัง acquire — terminalize ด้วย acquired fencing context
    //    เท่านั้น (outer catch ถือ snapshot เก่า → CAS miss → run ค้าง running)
    //    CAS miss = fencing หายระหว่างเดิน → false (ไม่นับเป็น handled)
    return await failRun(acquired, `wait timeout processing error: ${(err as Error).message}`);
  }
}

export const workflowEngine = {
  getActiveRun,
  cancelActiveRuns,
  matchAndRun,
  resumeFlow,
  resumeTimerRun,
  sweepDueTimerRuns,
  checkWaitTimeouts,
  validateWaitAnswer,
  runInboundWorkflowStage,
  runInboundDispatch,
  escalateAiRun,
  setMarketplaceAdapter,
  matchAndRunEvent,
};
