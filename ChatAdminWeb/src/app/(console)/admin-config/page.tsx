"use client";
import { useState, useEffect, useCallback } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Loading } from "@/components/ui/Loading";
import { PageShell } from "@/components/ui/PageShell";
import { SettingsNavigation, type SettingsSection } from "@/components/settings/SettingsNavigation";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import {
  RefreshCw, Sliders, Clock, MessageCircle, Save,
  Check, AlertCircle, Info, GitBranch, Image as ImageIcon, Film,
} from "lucide-react";
import { useAuth } from "@/lib/authStore";
import { canEditPage } from "@/lib/roles";
import { api } from "@/lib/apiClient";
import { toast, useToastError } from "@/components/ui/Toast";
import { confirm } from "@/components/ui/ConfirmDialog";

// ─── Types ────────────────────────────────────────────────

interface AdminConfig {
  bot_buffer_enabled: boolean;
  bot_buffer_window_ms: number;
  bot_buffer_max_messages: number;
  // ⚡ Phase 1F — media buffer config (แยกจาก text)
  bot_buffer_window_media_ms: number;
  bot_buffer_max_media_messages: number;
  // ⚡ Phase 2Q — concurrency limit
  bot_concurrency_limit: number;
  workflow_enabled: boolean;
  workflow_run_timeout_ms: number;
  // ⚡ G2 — assignment: จ่ายงานให้แอดมินคนเดิม
  assignment_prefer_previous_admin: boolean;
  // ⚡ iTime attendance — ใช้ตารางเวร iTime ตัดสินคนรับแชท
  itime_schedule_enabled: boolean;
  business_hours_start: string;
  business_hours_end: string;
  ot_gap_minutes: number;
  // ⚡ Phase 8 — LLM context limit (จำนวนสินค้าที่ส่งเข้า LLM)
  llm_context_limit: number;
  updated_by: string;
  updated_at: string;
}

// ─── Slider (minimal — thin line + small dot, dark theme) ──

interface SliderProps {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  format?: (v: number) => string;
}

function MinimalSlider({ value, min, max, step, onChange, disabled, format }: SliderProps) {
  const percent = ((value - min) / (max - min)) * 100;
  return (
    <div className={`flex items-center gap-3 ${disabled ? "opacity-50" : ""}`}>
      <div className="relative flex-1 h-6 flex items-center">
        {/* Track background */}
        <div className="absolute left-0 right-0 h-1 rounded-full bg-surface-3" />
        {/* Track fill */}
        <div
          className="absolute left-0 h-1 rounded-full bg-brand/60 transition-all"
          style={{ width: `${percent}%` }}
        />
        {/* Native input (transparent, on top) */}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />
        {/* Dot (visual) */}
        <div
          className="absolute w-4 h-4 rounded-full bg-white shadow-md border-2 border-brand/50 transition-all pointer-events-none"
          style={{ left: `calc(${percent}% - 8px)` }}
        />
      </div>
      <span className="text-sm font-medium text-text tabular-nums min-w-[60px] text-right">
        {format ? format(value) : value}
      </span>
    </div>
  );
}

// ─── Toggle Switch ────────────────────────────────────────
// 🔒 P1b: Now using shared ToggleSwitch from @/components/ui/ToggleSwitch

// ─── Section wrapper (สำหรับขยายในอนาคต) ──────────────────

interface SectionProps {
  icon: React.ReactNode;
  title: string;
  description: string;
  badge?: string;
  children: React.ReactNode;
  disabled?: boolean;
}

function ConfigSection({ icon, title, description, badge, children, disabled }: SectionProps) {
  return (
    <Card className={`p-4 transition-opacity sm:p-5 ${disabled ? "opacity-60" : ""}`}>
      <div className="flex items-center gap-2.5 mb-1">
        <div className="w-8 h-8 rounded-lg bg-brand/10 flex items-center justify-center text-brand">
          {icon}
        </div>
        <div className="flex-1">
          <h2 className="text-sm font-semibold text-text">{title}</h2>
        </div>
        {badge && <Badge tone="brand">{badge}</Badge>}
      </div>
      <p className="text-xs text-text-muted mb-4 ml-10.5">{description}</p>
      <div className="space-y-4 ml-0">{children}</div>
    </Card>
  );
}

// ─── Main Page ────────────────────────────────────────────

export default function AdminConfigPage() {
  const { user } = useAuth();
  const editable = canEditPage(user, "admin-config");
  const { catchError } = useToastError();
  const [config, setConfig] = useState<AdminConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeSection, setActiveSection] = useState<SettingsSection>("buffer");

  // Draft (local state ก่อน save)
  const [bufferEnabled, setBufferEnabled] = useState(false);
  const [bufferWindow, setBufferWindow] = useState(6000);
  const [bufferMaxMsgs, setBufferMaxMsgs] = useState(5);
  // ⚡ Phase 1F — media buffer state
  const [bufferMediaWindow, setBufferMediaWindow] = useState(12000);
  const [bufferMediaMaxMsgs, setBufferMediaMaxMsgs] = useState(10);
  // ⚡ Phase 2Q — concurrency limit state
  const [concurrencyLimit, setConcurrencyLimit] = useState(50);
  const [workflowEnabled, setWorkflowEnabled] = useState(false);
  const [workflowTimeout, setWorkflowTimeout] = useState(1800000);
  // ⚡ G2 — assignment: จ่ายงานให้แอดมินคนเดิม
  const [preferPreviousAdmin, setPreferPreviousAdmin] = useState(true);
  const [itimeEnabled, setItimeEnabled] = useState(false);
  const [businessHoursStart, setBusinessHoursStart] = useState("09:00");
  const [businessHoursEnd, setBusinessHoursEnd] = useState("18:00");
  const [otGapMinutes, setOtGapMinutes] = useState(30);
  // ⚡ Phase 8 — LLM context limit
  const [llmContextLimit, setLlmContextLimit] = useState(30);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api().get<{ config: AdminConfig }>("/admin-config");
      setConfig(r.data.config);
      setBufferEnabled(r.data.config.bot_buffer_enabled);
      setBufferWindow(r.data.config.bot_buffer_window_ms);
      setBufferMaxMsgs(r.data.config.bot_buffer_max_messages);
      // ⚡ Phase 1F — media buffer
      setBufferMediaWindow(r.data.config.bot_buffer_window_media_ms ?? 12000);
      setBufferMediaMaxMsgs(r.data.config.bot_buffer_max_media_messages ?? 10);
      // ⚡ Phase 2Q — concurrency limit
      setConcurrencyLimit(r.data.config.bot_concurrency_limit ?? 50);
      setWorkflowEnabled(r.data.config.workflow_enabled ?? false);
      setWorkflowTimeout(r.data.config.workflow_run_timeout_ms ?? 1800000);
      setPreferPreviousAdmin(r.data.config.assignment_prefer_previous_admin ?? true);
      setItimeEnabled(r.data.config.itime_schedule_enabled ?? false);
      setBusinessHoursStart(r.data.config.business_hours_start ?? "09:00");
      setBusinessHoursEnd(r.data.config.business_hours_end ?? "18:00");
      setOtGapMinutes(r.data.config.ot_gap_minutes ?? 30);
      // ⚡ Phase 8 — LLM context limit
      setLlmContextLimit(r.data.config.llm_context_limit ?? 30);
    } catch (err) {
      catchError(err, "โหลดการตั้งค่าไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, [catchError]);

  useEffect(() => {
    load();
  }, [load]);

  // เช็คว่ามีการเปลี่ยนค่าไหม (สำหรับปุ่มบันทึก)
  const hasChanges = config
    ? bufferEnabled !== config.bot_buffer_enabled ||
      bufferWindow !== config.bot_buffer_window_ms ||
      bufferMaxMsgs !== config.bot_buffer_max_messages ||
      bufferMediaWindow !== (config.bot_buffer_window_media_ms ?? 12000) ||
      bufferMediaMaxMsgs !== (config.bot_buffer_max_media_messages ?? 10) ||
      concurrencyLimit !== (config.bot_concurrency_limit ?? 50) ||
      workflowTimeout !== (config.workflow_run_timeout_ms ?? 1800000) ||
      preferPreviousAdmin !== (config.assignment_prefer_previous_admin ?? true) ||
      businessHoursStart !== (config.business_hours_start ?? "09:00") ||
      businessHoursEnd !== (config.business_hours_end ?? "18:00") ||
      otGapMinutes !== (config.ot_gap_minutes ?? 30) ||
      llmContextLimit !== (config.llm_context_limit ?? 30)
    : false;

  async function handleSave() {
    const ok = await confirm.ask({
      title: "บันทึกการตั้งค่า?",
      message: "ยืนยันการบันทึกการตั้งค่าของแอดมิน",
      confirmText: "บันทึก",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const r = await api().put<{ ok: boolean; config: AdminConfig }>("/admin-config", {
        bot_buffer_enabled: bufferEnabled,
        bot_buffer_window_ms: bufferWindow,
        bot_buffer_max_messages: bufferMaxMsgs,
        // ⚡ Phase 1F — media buffer
        bot_buffer_window_media_ms: bufferMediaWindow,
        bot_buffer_max_media_messages: bufferMediaMaxMsgs,
        // ⚡ Phase 2Q — concurrency limit
        bot_concurrency_limit: concurrencyLimit,
        workflow_run_timeout_ms: workflowTimeout,
        // ⚡ G2 — assignment
        assignment_prefer_previous_admin: preferPreviousAdmin,
        business_hours_start: businessHoursStart,
        business_hours_end: businessHoursEnd,
        ot_gap_minutes: otGapMinutes,
        // ⚡ Phase 8 — LLM context limit
        llm_context_limit: llmContextLimit,
      });
      setConfig(r.data.config);
      toast.success("บันทึกการตั้งค่าแล้ว");
    } catch (err) {
      catchError(err, "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickToggle(key: "bot_buffer_enabled" | "workflow_enabled" | "itime_schedule_enabled", value: boolean) {
    // 🔒 P2a: Confirm before toggling high-impact settings
    const label = { bot_buffer_enabled: "Buffering", workflow_enabled: "Workflow Engine", itime_schedule_enabled: "iTime Schedule" }[key];
    const action = value ? "เปิด" : "ปิด";
    const ok = await confirm.ask({
      title: `${action}${label} ใช่ไหม?`,
      message: `การ${action}จะมีผลต่อการทำงานของบอททันที`,
      variant: value ? "primary" : "danger",
    });
    if (!ok) return;
    // Toggle แบบกดแล้วบันทึกทันที (ไม่ต้องกดปุ่มบันทึก)
    setSaving(true);
    try {
      const r = await api().put<{ ok: boolean; config: AdminConfig }>("/admin-config", {
        [key]: value,
      });
      setConfig(r.data.config);
      setBufferEnabled(r.data.config.bot_buffer_enabled);
      setWorkflowEnabled(r.data.config.workflow_enabled ?? false);
      setItimeEnabled(r.data.config.itime_schedule_enabled ?? false);
      toast.success(`${value ? "เปิด" : "ปิด"} ${label} แล้ว`);
    } catch (err) {
      catchError(err, "บันทึกไม่สำเร็จ");
      if (key === "bot_buffer_enabled") setBufferEnabled(!value);
      if (key === "workflow_enabled") setWorkflowEnabled(!value);
      if (key === "itime_schedule_enabled") setItimeEnabled(!value);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center">
        <Loading size={32} />
      </div>
    );
  }

  return (
    <PageShell
      icon={Sliders}
      title="ตั้งค่าแอดมิน"
      helpHref="/help#admin-config"
      subtitle="การตั้งค่าที่แอดมินปรับได้ · ส่วนตั้งค่าระบบเป็นสิทธิ์ Dev/SuperAdmin"
      actions={
        <>
          <Button size="sm" variant="outline" onClick={load} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> รีเฟรช
          </Button>
          {hasChanges && (
            <Button size="sm" onClick={handleSave} disabled={saving || !editable}>
              {saving ? <Loading size={14} /> : <Save size={14} />} บันทึก
            </Button>
          )}
        </>
      }
      contentClassName="mx-auto w-full max-w-[1440px] p-3 sm:p-5 space-y-3"
    >
        {/* Read-only banner */}
        {!editable && (
          <div className="flex items-center gap-2 bg-surface-2 border border-border rounded-lg p-2.5 text-xs text-text-muted">
            <AlertCircle size={14} className="text-text-subtle" />
            คุณเป็นผู้ดูแลระบบระดับอ่านได้อย่างเดียว — ต้องเป็น Admin ขึ้นไปถึงจะเปลี่ยนการตั้งค่าได้
          </div>
        )}

        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_208px] lg:items-start">
          <SettingsNavigation page="admin-config" activeSection={activeSection} onSectionChange={setActiveSection} />
          <section id="settings-section-panel" aria-label={activeSection === "buffer" ? "รวมข้อความ" : activeSection === "workflow" ? "Workflow" : activeSection === "assignment" ? "มอบหมายงาน" : "LLM"}
            className="order-last min-w-0 space-y-3 lg:order-first">
        {/* ─── Section: Bot Message Buffering ─── */}
        {activeSection === "buffer" && <ConfigSection
          icon={<MessageCircle size={16} />}
          title="การรวมข้อความ (Buffering)"
          description="รอให้ลูกค้าหยุดพิมพ์ แล้วรวมทุกข้อความเป็น 1 คำถาม — ลดการตอบเกินจำเป็นและประหยัด token"
          badge={bufferEnabled ? "เปิดอยู่" : "ปิดอยู่"}
        >
          {/* Toggle */}
          <div className="flex items-center justify-between py-3 border-b border-border/60">
            <div className="flex-1 mr-3">
              <div className="text-sm font-medium text-text">เปิด Buffering</div>
              <div className="text-[11px] text-text-muted mt-0.5">
                รวมข้อความหลายท่อนเป็น 1 คำถามก่อนส่งบอท
              </div>
            </div>
            <ToggleSwitch
              enabled={bufferEnabled}
              onChange={() => editable && handleQuickToggle("bot_buffer_enabled", !bufferEnabled)}
              disabled={!editable || saving}
            />
          </div>

          {/* Window slider */}
          <div className={`py-3 border-b border-border/60 space-y-2 ${!bufferEnabled ? "pointer-events-none" : ""}`}>
            <div className="flex items-center gap-2">
              <Clock size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">รอ X วินาทีหลังข้อความสุดท้าย</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ถ้าลูกค้าพิมพ์ต่อในช่วงเวลานี้ จะรีเซ็ตตัวนับใหม่ — รอจนกว่าจะหยุดพิมพ์
            </p>
            <MinimalSlider
              value={bufferWindow}
              min={1000}
              max={30000}
              step={500}
              onChange={setBufferWindow}
              disabled={!editable || !bufferEnabled}
              format={(v) => `${(v / 1000).toFixed(1)}s`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>1s (เร็ว)</span>
              <span>30s (นาน)</span>
            </div>
          </div>

          {/* Max messages slider */}
          <div className={`py-3 border-b border-border/60 space-y-2 ${!bufferEnabled ? "pointer-events-none" : ""}`}>
            <div className="flex items-center gap-2">
              <MessageCircle size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">สูงสุด X ข้อความต่อ Buffer</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ถ้าครบจำนวนนี้ในช่วงเวลารอ — ประมวลผลทันที ไม่รอต่อ
            </p>
            <MinimalSlider
              value={bufferMaxMsgs}
              min={1}
              max={20}
              step={1}
              onChange={setBufferMaxMsgs}
              disabled={!editable || !bufferEnabled}
              format={(v) => `${v} ข้อความ`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>1 (ทันที)</span>
              <span>20 (รอนาน)</span>
            </div>
          </div>

          {/* ⚡ Phase 1F — Media Buffer (รูป/วิดีโอ) */}
          <div className={`py-3 border-b border-border/60 space-y-2 ${!bufferEnabled ? "pointer-events-none" : ""}`}>
            <div className="flex items-center gap-2">
              <ImageIcon size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">Buffer รูป/วิดีโอ — รอ X วินาที</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ถ้าลูกค้าส่งรูป/วิดีโอ → ใช้เวลารอนานกว่า text (ให้ส่งรูปได้หลายรูปก่อน flush)
            </p>
            <MinimalSlider
              value={bufferMediaWindow}
              min={3000}
              max={60000}
              step={1000}
              onChange={setBufferMediaWindow}
              disabled={!editable || !bufferEnabled}
              format={(v) => `${(v / 1000).toFixed(0)}s`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>3s</span>
              <span>60s</span>
            </div>
          </div>

          <div className={`py-3 border-b border-border/60 space-y-2 ${!bufferEnabled ? "pointer-events-none" : ""}`}>
            <div className="flex items-center gap-2">
              <Film size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">Buffer รูป/วิดีโอ — สูงสุด X รูป/ข้อความ</span>
            </div>
            <p className="text-[11px] text-text-muted">
              จำนวนสูงสุดของรูป/วิดีโอ + ข้อความที่รวมใน buffer ถ้าครบ → flush ทันที
            </p>
            <MinimalSlider
              value={bufferMediaMaxMsgs}
              min={3}
              max={30}
              step={1}
              onChange={setBufferMediaMaxMsgs}
              disabled={!editable || !bufferEnabled}
              format={(v) => `${v} รูป/ข้อความ`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>3</span>
              <span>30</span>
            </div>
          </div>

          {/* Info box */}
          <div className="flex items-start gap-2 rounded-lg bg-info/5 border border-info/15 p-3">
            <Info size={14} className="text-info-dark flex-shrink-0 mt-0.5" />
            <div className="text-[11px] text-text-muted leading-relaxed">
              <span className="text-info-dark font-medium">ตัวอย่าง:</span> ลูกค้าพิมพ์ &quot;สนใจหัวชาร์จ&quot; → &quot;มี 220W ไหม&quot; → &quot;ส่งรูปได้ไหม&quot; รัวๆ
              ระบบจะรวมเป็น 1 คำถาม ส่งบอท 1 ครั้ง ตอบ 1 คำตอบ
            </div>
          </div>
        </ConfigSection>}

        {/* ─── Section: Bot Concurrency Limit (⚡ Phase 2Q) ─── */}
        {activeSection === "buffer" && <ConfigSection
          icon={<Sliders size={16} />}
          title="จำนวนการยิงบอทขนานกัน (Concurrency)"
          description="จำกัดจำนวน callBot ที่ยิงไป Python bot พร้อมกัน — ป้องกันบอทโอเวอร์โหลดเมื่อข้อความเข้าเยอะ"
          badge={`${concurrencyLimit} reqs`}
        >
          <div className="py-3 space-y-2">
            <div className="flex items-center gap-2">
              <Sliders size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">ยิงบอทสูงสุด X ข้อความพร้อมกัน</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ถ้าข้อความเข้าเยอะ → ยิงบอทขนานกันได้สูงสุด X ครั้ง ที่เหลือรอในคิว — ปรับตามความสามารถของ Python bot
            </p>
            <MinimalSlider
              value={concurrencyLimit}
              min={1}
              max={200}
              step={1}
              onChange={setConcurrencyLimit}
              disabled={!editable}
              format={(v) => `${v} reqs`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>1 (ช้า ปลอดภัย)</span>
              <span>200 (เร็ว กล้าเสี่ยง)</span>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg bg-info/5 border border-info/15 p-3">
            <Info size={14} className="text-info-dark flex-shrink-0 mt-0.5" />
            <div className="text-[11px] text-text-muted leading-relaxed">
              <span className="text-info-dark font-medium">ตัวอย่าง:</span> 500 ข้อความเข้ามา → buffer รวมเป็น 200 context
              → ถ้าตั้ง 50 → ยิงบอท 50 ขนานกัน → เสร็จ → ยิง 50 ถัดไป → ใช้เวลา ~4 รอบ
            </div>
          </div>
        </ConfigSection>}

        {/* ─── Section: Workflow Engine ─── */}
        {activeSection === "workflow" && <ConfigSection
          icon={<GitBranch size={16} />}
          title="Workflow Engine (Flow Builder)"
          description="สวิตช์หลักเปิด/ปิดระบบ workflow — เมื่อเปิด ข้อความเข้าจะผ่าน workflow engine ก่อน trigger/bot"
          badge={workflowEnabled ? "เปิดอยู่" : "ปิดอยู่"}
        >
          {/* Toggle */}
          <div className="flex items-center justify-between py-3 border-b border-border/60">
            <div className="flex-1 mr-3">
              <div className="text-sm font-medium text-text">เปิด Workflow Engine</div>
              <div className="text-[11px] text-text-muted mt-0.5">
                เปิดใช้งานระบบ flow builder — ข้อความเข้าจะ match workflow ก่อน trigger เสมอ (ลำดับคงที่)
              </div>
            </div>
            <ToggleSwitch
              enabled={workflowEnabled}
              onChange={() => editable && handleQuickToggle("workflow_enabled", !workflowEnabled)}
              disabled={!editable || saving}
            />
          </div>

          {/* Timeout slider */}
          <div className={`py-3 space-y-2 ${!workflowEnabled ? "pointer-events-none opacity-60" : ""}`}>
            <div className="flex items-center gap-2">
              <Clock size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">Timeout รอ reply (นาที)</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ถ้า flow รอ reply เกินเวลานี้ → ยกเลิก run อัตโนมัติ (ใช้กับ legacy run ที่ไม่มี per-node timeout)
            </p>
            <MinimalSlider
              value={workflowTimeout}
              min={60000}
              max={3600000}
              step={60000}
              onChange={setWorkflowTimeout}
              disabled={!editable || !workflowEnabled}
              format={(v) => `${Math.round(v / 60000)} นาที`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>1 นาที</span>
              <span>60 นาที</span>
            </div>
          </div>

          {/* Info box */}
          <div className="flex items-start gap-2 rounded-lg bg-info/5 border border-info/15 p-3">
            <Info size={14} className="text-info-dark flex-shrink-0 mt-0.5" />
            <div className="text-[11px] text-text-muted leading-relaxed">
              <span className="text-info-dark font-medium">วิธีใช้:</span> สร้าง workflow ในหน้า Workflows →
              กำหนด trigger + flow → เปิดใช้งานที่นี่เพื่อให้ engine ทำงาน ·
              ปิดได้ทุกเมื่อ — ข้อความจะกลับไป trigger/bot ตามปกติ
            </div>
          </div>
        </ConfigSection>}

        {/* ─── Section: Assignment (G2) ─── */}
        {activeSection === "assignment" && <ConfigSection
          title="การมอบหมายงาน (Assignment)"
          icon={<GitBranch size={16} className="text-brand" />}
          description="ตั้งค่าวิธีจ่ายงานเมื่อบอทส่งต่อแอดมิน"
        >
          <div className="space-y-4">
            {/* Toggle: prefer previous admin */}
            <div className="flex items-center justify-between gap-4">
              <div className="flex-1">
                <div className="text-sm font-medium text-text">จ่ายงานให้แอดมินคนเดิม</div>
                <div className="text-[11px] text-text-muted mt-0.5">
                  เปิด = ส่งคืนแอดมินคนเดิมที่เคยตอบแชทนั้นก่อน ·
                  ปิด = จ่าย round-robin ตามคิวเลย (อาจได้แอดมินคนใหม่)
                </div>
              </div>
              <ToggleSwitch
                enabled={preferPreviousAdmin}
                disabled={!editable}
                onChange={() => editable && setPreferPreviousAdmin(!preferPreviousAdmin)}
              />
            </div>

            {/* Toggle: iTime schedule */}
            <div className="flex items-center justify-between gap-4 border-t border-border/60 pt-4">
              <div className="flex-1">
                <div className="text-sm font-medium text-text">ใช้ตาราง iTime (Attendance)</div>
                <div className="text-[11px] text-text-muted mt-0.5">
                  เปิด = คนที่รับแชทตัดสินจากตารางเวร iTime (แผนก Customer Service) + สถานะทีมในหน้า Team ·
                  ปิด = ใช้ปุ่มรับแชทของแอดมินแบบเดิม
                </div>
              </div>
              <ToggleSwitch
                enabled={itimeEnabled}
                disabled={!editable || saving}
                onChange={() => editable && handleQuickToggle("itime_schedule_enabled", !itimeEnabled)}
              />
            </div>

            <div className="space-y-3 border-t border-border/60 pt-4">
              <div>
                <div className="text-sm font-medium text-text">เวลาทำการและช่วงพักก่อน OT</div>
                <div className="text-[11px] text-text-muted mt-0.5">เวลา Bangkok (GMT+7) ใช้เป็นค่าเริ่มต้นของระบบและข้อความแจ้งลูกค้า</div>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-xs text-text-muted">
                  <span>เริ่มทำการ</span>
                  <input type="time" value={businessHoursStart} disabled={!editable || saving} onChange={(e) => setBusinessHoursStart(e.target.value)} className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text disabled:opacity-50" />
                </label>
                <label className="space-y-1 text-xs text-text-muted">
                  <span>เลิกทำการ</span>
                  <input type="time" value={businessHoursEnd} disabled={!editable || saving} onChange={(e) => setBusinessHoursEnd(e.target.value)} className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text disabled:opacity-50" />
                </label>
                <label className="space-y-1 text-xs text-text-muted">
                  <span>ช่วงพักก่อนเริ่ม OT (นาที)</span>
                  <input type="number" min={0} step={1} value={otGapMinutes} disabled={!editable || saving} onChange={(e) => setOtGapMinutes(Number(e.target.value))} className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text disabled:opacity-50" />
                </label>
              </div>
              <p className="text-[11px] text-text-muted">ค่าเริ่มต้น 09:00–18:00 และพักก่อน OT 30 นาที · ตัวอย่างตั้ง 40 นาที จะเริ่มพิจารณา OT ตั้งแต่ 18:40 และยังต้องให้แอดมินเปิดรับ OT เอง</p>
            </div>

            {/* Info box */}
            <div className="flex items-start gap-2 rounded-lg bg-info/5 border border-info/15 p-3">
              <Info size={14} className="text-info-dark flex-shrink-0 mt-0.5" />
              <div className="text-[11px] text-text-muted leading-relaxed">
                <span className="text-info-dark font-medium">วิธีใช้:</span> เปิดไว้ถ้าอยากให้ลูกค้าได้คุยกับแอดมินคนเดิมตลอด ·
                ปิดถ้าอยากกระจายงานเท่ากัน (round-robin) ·
                โหมด round-robin ตั้งค่าเพิ่มได้ที่หน้า Assignment Config
              </div>
            </div>
          </div>
        </ConfigSection>}

        {/* ⚡ Phase 8 — LLM Context Limit */}
        {activeSection === "model" && <ConfigSection
          title="LLM Context Limit"
          icon={<Sliders size={14} />}
          description="จำนวนสินค้าสูงสุดที่ส่งเป็น context ให้ LLM (แยกจาก frontend display)"
        >
          {/* slider — pattern เดียวกับ section อื่น (wrapper + label + min/max) */}
          <div className="py-3 space-y-2">
            <div className="flex items-center gap-2">
              <Sliders size={13} className="text-text-muted" />
              <span className="text-sm font-medium text-text">ส่งสินค้าเข้า LLM สูงสุด X ชิ้น</span>
            </div>
            <p className="text-[11px] text-text-muted">
              ค่าสูงขึ้น = LLM เห็นสินค้ามากขึ้น (ครอบคลุมมากขึ้น) แต่เพิ่ม token cost ·
              ค่าต่ำลง = ประหยัด token แต่อาจพลาดสินค้าที่เกี่ยวข้อง ·
              แยกจากจำนวนการ์ดสินค้าที่แสดงในหน้าแชท (ใช้ค่าจาก request limit)
            </p>
            <MinimalSlider
              value={llmContextLimit}
              min={10}
              max={50}
              step={5}
              onChange={(v) => editable && setLlmContextLimit(v)}
              disabled={!editable}
              format={(v) => `${v} ชิ้น`}
            />
            <div className="flex justify-between text-[10px] text-text-subtle">
              <span>10 (ประหยัด)</span>
              <span>50 (ครอบคลุม)</span>
            </div>
          </div>
        </ConfigSection>}
          </section>
        </div>

        {/* ─── Save bar (sticky bottom) ─── */}
        {hasChanges && (
          <div className="sticky bottom-0 -mx-3 px-3 sm:-mx-5 sm:px-5 py-3 bg-surface border-t border-border flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs text-text-muted">
              <AlertCircle size={14} className="text-warning" />
              มีการเปลี่ยนแปลงที่ยังไม่ได้บันทึก
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={load} disabled={saving}>
                ยกเลิก
              </Button>
              <Button size="sm" onClick={handleSave} disabled={saving || !editable}>
                {saving ? <Loading size={14} /> : <Save size={14} />} บันทึก
              </Button>
            </div>
          </div>
        )}

        {/* Last updated */}
        {config && (
          <div className="flex items-center gap-1.5 text-[10px] text-text-subtle pt-2">
            <Check size={10} className="text-success-dark" />
            อัปเดตล่าสุดโดย {config.updated_by} · {new Date(config.updated_at).toLocaleString("th-TH")}
          </div>
        )}

        {/* ─── Placeholder for future sections ─── */}
        <div className="text-center py-4">
          <span className="text-[10px] text-text-subtle">
            การตั้งค่าเพิ่มเติมจะเพิ่มที่นี่ในอนาคต (Routing, ฯลฯ)
          </span>
        </div>
    </PageShell>
  );
}
