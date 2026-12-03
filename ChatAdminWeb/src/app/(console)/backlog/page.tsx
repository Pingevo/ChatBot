"use client";
// Backlog distributor — จ่ายงาน pending_assignment ผ่าน handoff owner หรือ admin pool ที่เลือก
// superadmin/dev เท่านั้น (API guard: requireSuperadmin); Preview ไม่เขียน DB และ commit ทำเมื่อผู้ใช้ยืนยัน
import { SelectField } from "@/components/ui/SelectField";
import { Avatar } from "@/components/ui/Avatar";
import React, { useState, useEffect, useCallback } from "react";
import { Inbox, RefreshCw, Play, CheckCheck, Store, Clock3, MessageCircle, UsersRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useToastError } from "@/components/ui/Toast";
import { api } from "@/lib/apiClient";
import { PageIdentityMark } from "@/components/ui/PageIdentityMark";
import { HANDOFF_REASONS } from "@/lib/handoffReasons";

type BacklogSource = "ticket" | "botworker";
type BacklogMode = "round_robin_selected" | "least_loaded_selected" | "manual_quota";

interface BacklogItem {
  conversation_id: string;
  shop_id?: string;
  platform?: string;
  shop_name?: string;
  customer_name?: string;
  customer_avatar?: string;
  handoff_reason?: string;
  handoff_explanation?: string;
  assignment_reason?: string;
  pending_since?: string;
}

interface AdminRow {
  admin_id: string;
  name?: string;
  username?: string;
  role: string;
  active: boolean;
  is_accepting_chats?: boolean;
}

interface Plan {
  preview_id?: string;
  total_pending: number;
  planned: number;
  skipped: number;
  per_admin: Record<string, number>;
}

const MODE_LABELS: Record<BacklogMode, string> = {
  round_robin_selected: "Round-robin (ใช้คิวอัตโนมัติ)",
  least_loaded_selected: "Least-loaded (งานน้อยสุดก่อน)",
  manual_quota: "Manual quota (กำหนดจำนวนต่อคน)",
};

const PLATFORM_LABELS: Record<string, string> = {
  shopee: "Shopee",
  tiktok: "TikTok",
  lazada: "Lazada",
};

export default function BacklogPage() {
  const { catchError } = useToastError();
  const [source, setSource] = useState<BacklogSource>("ticket");
  const [items, setItems] = useState<BacklogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showPaused, setShowPaused] = useState(false);
  const [mode, setMode] = useState<BacklogMode>("round_robin_selected");
  const [limit, setLimit] = useState(50);
  const [quotas, setQuotas] = useState<Record<string, number>>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [committing, setCommitting] = useState(false);
  const [lastResult, setLastResult] = useState<string | null>(null);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api().get<{ items: BacklogItem[]; total: number }>("/assignment/backlog", {
        params: { source },
      });
      setItems(r.data.items || []);
    } catch (e) {
      catchError(e, "โหลดงานค้างไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    loadItems();
    setPlan(null);
  }, [loadItems]);

  useEffect(() => {
    api().get<{ users: AdminRow[] }>("/users/list").then((r) => {
      setAdmins((r.data.users || []).filter((u) => u.role === "admin" && u.active));
    }).catch(() => setAdmins([]));
  }, []);

  const visibleAdmins = showPaused ? admins : admins.filter((a) => a.is_accepting_chats !== false);
  const requiresAdminPool = mode !== "round_robin_selected";

  function toggleAdmin(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setPlan(null);
  }

  async function preview() {
    try {
      const r = await api().post<{ plan: Plan; preview_id?: string }>("/assignment/backlog/preview", {
        source,
        admin_ids: requiresAdminPool ? [...selected] : [],
        mode,
        limit,
        quotas: mode === "manual_quota" ? quotas : undefined,
      });
      setPlan({ ...r.data.plan, preview_id: r.data.preview_id });
    } catch (e) {
      catchError(e, "preview ไม่สำเร็จ");
    }
  }

  async function commit() {
    if (!plan || plan.planned === 0) return;
    setCommitting(true);
    try {
      const idem = `bw-${source}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const r = await api().post<{
        applied: number;
        queued: number;
        failed: number;
        skipped_race: number;
        idempotent_replay: boolean;
      }>("/assignment/backlog/commit", {
        source,
        admin_ids: requiresAdminPool ? [...selected] : [],
        mode,
        limit,
        quotas: mode === "manual_quota" ? quotas : undefined,
        idem_key: idem,
        preview_id: plan.preview_id,
      });
      setLastResult(
        `จ่ายสำเร็จ ${r.data.applied} งาน${r.data.queued ? ` · ยังรอแอดมิน ${r.data.queued} งาน` : ""}` +
        `${r.data.failed ? ` · ต้องลองใหม่ ${r.data.failed} งาน` : ""}` +
        `${r.data.skipped_race ? ` · ข้าม ${r.data.skipped_race} งานที่มีการเปลี่ยนแปลง` : ""}` +
        `${r.data.idempotent_replay ? " · รายการนี้ถูกจ่ายไปแล้ว" : ""}`
      );
      setPlan(null);
      await loadItems();
    } catch (e) {
      catchError(e, "commit ไม่สำเร็จ");
    } finally {
      setCommitting(false);
    }
  }

  return (
    <div className="backlog-page phone-page-shell mx-auto h-full min-w-0 max-w-6xl space-y-6 overflow-x-hidden overflow-y-auto p-4 sm:p-6">
      <header className="flex min-w-0 flex-wrap items-center gap-3">
        <PageIdentityMark kind="testing" icon={Inbox} className="h-9 w-9 shrink-0" />
        <div className="min-w-0 flex-1">
          <h1 className="phone-page-title text-xl font-semibold text-text">งานค้างรอจ่าย</h1>
          <p className="mt-0.5 text-sm text-text-muted">เลือกเคส handoff ที่ยังไม่มีแอดมินดูแล แล้วจ่ายเข้าคิว</p>
        </div>
        <Badge tone="neutral">superadmin/dev</Badge>
      </header>

      <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5" aria-label="ตัวเลือกการจ่ายงานค้าง">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <div className="inline-flex rounded-xl border border-border bg-surface-2 p-1" role="group" aria-label="แหล่งข้อมูล">
              {(["ticket", "botworker"] as const).map((s) => {
                const active = source === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSource(s)}
                    className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${active ? "bg-surface text-brand shadow-sm" : "text-text-muted hover:text-text"}`}
                  >
                    {s === "ticket" ? "Tickets จริง" : "Botworker sandbox"}
                  </button>
                );
              })}
            </div>
            <div className="rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm text-text-muted">
              เคสที่รอ <b className="ml-1 text-text">{items.length}</b>
            </div>
            <Button size="sm" variant="outline" onClick={loadItems} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> รีเฟรช
            </Button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <SelectField
              value={mode}
              aria-label="วิธีจ่ายงาน"
              onChange={(e) => { setMode(e.target.value as BacklogMode); setPlan(null); }}
              className="min-w-[230px] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text"
            >
              {Object.entries(MODE_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField>
            <label className="flex items-center gap-2 text-sm text-text-muted">
              สูงสุด
              <input
                type="number" min={1} max={500} value={limit}
                onChange={(e) => { setLimit(Number(e.target.value) || 50); setPlan(null); }}
                className="w-20 rounded-lg border border-border bg-surface px-2 py-2 text-sm text-text"
              />
              เคส
            </label>
            <Button
              size="sm"
              variant="outline"
              data-audit-control="preview_backlog"
              onClick={preview}
              disabled={loading || items.length === 0 || (requiresAdminPool && selected.size === 0)}
            >
              <Play size={14} /> Preview
            </Button>
          </div>
        </div>

        {mode === "round_robin_selected" ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-brand/20 bg-brand/5 px-3 py-2.5 text-sm text-text-muted">
            <UsersRound size={17} className="mt-0.5 shrink-0 text-brand" />
            <p>ใช้คิว handoff ปกติอัตโนมัติ โดยยังยึดการส่งกลับแอดมินเดิมตามการตั้งค่าระบบ Preview จะไม่ขยับคิว</p>
          </div>
        ) : (
          <p className="mt-4 text-sm text-text-muted">เลือกแอดมินที่ต้องการก่อนทำ Preview เพื่อคำนวณการกระจายงาน</p>
        )}
      </section>

      {requiresAdminPool && (
        <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5" aria-label="เลือกแอดมิน">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <UsersRound size={17} className="text-brand" />
            <h2 className="text-sm font-semibold text-text">เลือก admin pool</h2>
            <Badge tone="neutral">เลือกแล้ว {selected.size} คน</Badge>
            <label className="ml-auto flex items-center gap-1.5 text-xs text-text-muted">
              <input type="checkbox" checked={showPaused} onChange={(e) => setShowPaused(e.target.checked)} />
              แสดงแอดมินที่พักรับแชท
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {visibleAdmins.map((admin) => {
              const paused = admin.is_accepting_chats === false;
              const isSelected = selected.has(admin.admin_id);
              return (
                <button
                  key={admin.admin_id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggleAdmin(admin.admin_id)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${isSelected ? "border-brand bg-brand/10 text-brand" : "border-border bg-surface-2 text-text-muted hover:border-brand/50"}`}
                >
                  {admin.name || admin.username || admin.admin_id}{paused ? " · พักรับ" : ""}
                </button>
              );
            })}
            {visibleAdmins.length === 0 && <span className="text-xs text-text-subtle">ไม่มีแอดมินที่เปิดรับแชท</span>}
          </div>
        </section>
      )}

      {mode === "manual_quota" && selected.size > 0 && (
        <section className="rounded-2xl border border-border bg-surface p-4 shadow-sm" aria-label="กำหนด quota ต่อแอดมิน">
          <h2 className="mb-3 text-sm font-semibold text-text">จำนวนเคสต่อคน</h2>
          <div className="flex flex-wrap gap-3">
            {[...selected].map((id) => {
              const admin = admins.find((row) => row.admin_id === id);
              return (
                <label key={id} className="flex items-center gap-2 text-sm text-text">
                  {admin?.name || admin?.username || id}
                  <input
                    type="number" min={0} value={quotas[id] ?? 0}
                    onChange={(e) => { setQuotas((current) => ({ ...current, [id]: Number(e.target.value) || 0 })); setPlan(null); }}
                    className="w-16 rounded-lg border border-border bg-surface-2 px-2 py-1.5 text-text"
                  />
                </label>
              );
            })}
          </div>
        </section>
      )}

      {plan && (
        <section className="rounded-2xl border border-brand/30 bg-brand/5 p-4 shadow-sm sm:p-5" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-text">ตรวจสอบก่อนจ่าย</h2>
            <Badge tone="neutral">Preview ยังไม่เขียน DB</Badge>
          </div>
          <p className="mt-2 text-sm text-text-muted">
            ค้างทั้งหมด {plan.total_pending} · จะดำเนินการ {plan.planned} · เกินจำนวนที่ตั้งไว้ {plan.skipped}
          </p>
          {mode === "round_robin_selected" ? (
            <p className="mt-2 text-sm font-medium text-brand">จะแจกแต่ละเคสผ่านคิว Round-robin ปกติเมื่อยืนยัน</p>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {Object.entries(plan.per_admin).map(([id, count]) => {
                const admin = admins.find((row) => row.admin_id === id);
                return <Badge key={id} tone="brand">{admin?.name || admin?.username || id}: {count} เคส</Badge>;
              })}
            </div>
          )}
          <Button
            size="sm"
            className="mt-4"
            data-audit-control="commit_backlog"
            onClick={commit}
            disabled={committing || plan.planned === 0}
          >
            <CheckCheck size={14} /> {committing ? "กำลังจ่าย..." : `ยืนยันดำเนินการ ${plan.planned} เคส`}
          </Button>
        </section>
      )}

      <section aria-label="รายการเคสที่รอจ่าย">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text">เคสที่รอจ่าย</h2>
          <span className="text-xs text-text-subtle">แสดงสูงสุด 50 รายการ · เรียงจากรอนานสุด</span>
        </div>
        {loading ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-label="กำลังโหลดเคส">
            {[0, 1, 2, 3].map((key) => <div key={key} className="h-40 animate-pulse rounded-2xl border border-border bg-surface" />)}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-surface px-5 py-12 text-center">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-text-subtle"><Inbox size={23} /></span>
            <h3 className="mt-3 text-sm font-semibold text-text">ไม่มีเคสค้างรอจ่าย</h3>
            <p className="mt-1 text-sm text-text-muted">เมื่อมีเคส handoff ที่ยังไม่มีแอดมินดูแล จะแสดงที่นี่</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {items.slice(0, 50).map((item) => {
              const customerName = item.customer_name?.trim() || "ลูกค้าไม่ระบุชื่อ";
              const reasonLabel = item.handoff_reason ? HANDOFF_REASONS[item.handoff_reason] : undefined;
              const caseTitle = reasonLabel || item.handoff_explanation || "ไม่ระบุสาเหตุ";
              const pendingDate = item.pending_since ? new Date(item.pending_since) : null;
              const pendingLabel = pendingDate && Number.isFinite(pendingDate.getTime())
                ? new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" }).format(pendingDate)
                : "เวลาไม่ระบุ";
              return (
                <article key={item.conversation_id} className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm transition-shadow hover:shadow-md">
                  <div className="flex min-w-0 items-center gap-3 p-4">
                    <Avatar name={customerName} src={item.customer_avatar} size={46} className="shrink-0" />
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-text">{customerName}</h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <Badge tone="neutral">{PLATFORM_LABELS[item.platform || ""] || item.platform || "ไม่ระบุช่องทาง"}</Badge>
                        <span className="inline-flex min-w-0 items-center gap-1 text-xs text-text-muted">
                          <Store size={13} className="shrink-0" />
                          <span className="truncate">{item.shop_name || "ไม่ระบุชื่อร้าน"}</span>
                        </span>
                      </div>
                    </div>
                    <Badge tone="warning">รอจ่าย</Badge>
                  </div>

                  <div className="mx-4 rounded-xl border border-border/70 bg-surface-2/70 p-3">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-text-subtle">เหตุผลที่ handoff</div>
                    <p className="mt-1 text-sm font-medium leading-5 text-text">{caseTitle}</p>
                    {reasonLabel && item.handoff_explanation && (
                      <p className="mt-1 line-clamp-2 text-xs leading-5 text-text-muted">{item.handoff_explanation}</p>
                    )}
                  </div>

                  <footer className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-3 text-[11px] text-text-subtle">
                    <span className="inline-flex min-w-0 items-center gap-1 font-mono" title={item.conversation_id}>
                      <MessageCircle size={12} className="shrink-0" />
                      <span className="truncate">{item.conversation_id}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <Clock3 size={12} /> รอตั้งแต่ {pendingLabel}
                    </span>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
        {items.length > 50 && <p className="mt-3 text-center text-xs text-text-subtle">ยังมีอีก {items.length - 50} เคสที่ไม่ได้แสดง</p>}
      </section>

      {lastResult && <div className="rounded-xl border border-success/30 bg-success/5 p-3 text-sm text-success-dark" role="status">{lastResult}</div>}
    </div>
  );
}
