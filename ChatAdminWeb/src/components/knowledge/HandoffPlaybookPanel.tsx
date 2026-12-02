"use client";
// HandoffPlaybookPanel — Case Playbook ของ handoff bot (collection handoff_playbooks, _id = handoff_reason)
// v4 ติด flag handoff+reason → บอท handoff เลือก playbook ของ reason นั้น: ขอข้อมูลที่ตั้งไว้ครั้งเดียวแล้วส่งแอดมิน
// มี "หัวข้อที่ขอ" → LLM เกลาคำ (เนื้อหาเท่าเดิม) · ไม่มี/LLM ล้ม → ข้อความคงที่ · ทุกข้อความยังต้องผ่านผู้ตรวจก่อนส่ง
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading } from "@/components/ui/Loading";
import { ModalLayer } from "@/components/ui/ModalLayer";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { toast } from "@/components/ui/Toast";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/lib/authStore";
import { canEditPage } from "@/lib/roles";
import { HANDOFF_REASONS } from "@/lib/handoffReasons";
import { BookOpen, Pencil, Plus, Search, X } from "lucide-react";

type Playbook = {
  id: string; enabled: boolean; label: string; fields: string[]; closing: string; fallback_text: string;
  order_field?: string; ack_text?: string; style_hint?: string; updated_at?: string; updated_by?: string;
};
type Draft = Omit<Playbook, "fields"> & { fieldsText: string; isNew: boolean };

const EMPTY: Draft = { id: "", enabled: true, label: "", fieldsText: "", closing: "", fallback_text: "", order_field: "", ack_text: "", style_hint: "", isNew: true };
const toDraft = (p: Playbook): Draft => ({ ...p, fieldsText: p.fields.join("\n"), isNew: false, order_field: p.order_field || "", ack_text: p.ack_text || "", style_hint: p.style_hint || "" });
const parseFields = (t: string) => t.split("\n").map((s) => s.trim()).filter(Boolean);
const input = "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus:outline-none focus:border-brand";

export function HandoffPlaybookPanel() {
  const user = useAuth((s) => s.user);
  const editable = canEditPage(user, "kb");
  const [rows, setRows] = useState<Playbook[] | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "on" | "off" | "missing">("all");

  const load = useCallback(async () => {
    try { setRows((await api().get<{ playbooks: Playbook[] }>("/handoff-playbooks")).data.playbooks); }
    catch { toast.error("โหลด Case Playbook ไม่สำเร็จ"); setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!edit) return;
    const fields = parseFields(edit.fieldsText);
    setSaving(true);
    try {
      await api().put("/handoff-playbooks", {
        id: edit.id.trim(), enabled: edit.enabled, label: edit.label, fields, closing: edit.closing,
        fallback_text: edit.fallback_text, order_field: edit.order_field, ack_text: edit.ack_text, style_hint: edit.style_hint,
      });
      toast.success("บันทึก Playbook แล้ว");
      setEdit(null);
      await load();
    } catch (e) {
      const d = (e as { response?: { data?: { detail?: string; error?: string } } })?.response?.data;
      toast.error(`บันทึกไม่สำเร็จ${d?.detail || d?.error ? ` — ${d.detail || d.error}` : ""}`);
    } finally { setSaving(false); }
  }

  async function toggle(p: Playbook) {
    try {
      await api().put("/handoff-playbooks", { ...p, enabled: !p.enabled });
      await load();
    } catch { toast.error("เปลี่ยนสถานะไม่สำเร็จ"); }
  }

  if (!rows) return <div className="flex justify-center py-12"><Loading size={24} /></div>;

  // รวม reason ทั้งหมดเป็น list เดียว: มี playbook (เปิด → ปิด) → ยังไม่มี; reason ไม่รู้จักไว้ท้าย
  const byId = new Map(rows.map((r) => [r.id, r]));
  const known = Object.keys(HANDOFF_REASONS);
  const play = known.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
  const missing = known.filter((id) => !byId.has(id));
  const unknown = rows.filter((r) => !(r.id in HANDOFF_REASONS));
  const ordered = [...play.filter((p) => p.enabled), ...play.filter((p) => !p.enabled), ...unknown];

  const needle = q.trim().toLowerCase();
  const match = (p?: Playbook, th?: string) =>
    !needle || !!p && [p.id, p.label, p.fallback_text, ...p.fields].some((s) => s.toLowerCase().includes(needle)) || !!th && th.toLowerCase().includes(needle);
  const keep = (p?: Playbook, th?: string) =>
    match(p, th) && (filter === "all" || (filter === "missing" ? !p : !!p && (filter === "on") === p.enabled));
  const shownPlay = ordered.filter((p) => keep(p, HANDOFF_REASONS[p.id]));
  const shownMissing = missing.filter((id) => keep(undefined, id && HANDOFF_REASONS[id]) || (needle && id.toLowerCase().includes(needle)));

  const draftFields = edit ? parseFields(edit.fieldsText) : [];
  const FILTERS = [["all", "ทั้งหมด"], ["on", "เปิด"], ["off", "ปิด"], ["missing", "ยังไม่มี"]] as const;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-surface-2 px-4 py-3 text-xs text-text-muted leading-5">
        เมื่อ ChatBlackshark v4 ส่ง flag ส่งแอดมิน บอท handoff จะเลือก Playbook ตามเหตุผล (reason) แล้วขอข้อมูลที่ตั้งไว้ <b>ครั้งเดียว</b> จากนั้นส่งแอดมินและบอทเงียบ ·
        ถ้ามี &quot;หัวข้อที่ขอ&quot; ข้อความจะถูก LLM เกลาคำให้ไม่ซ้ำ (ใจความเท่าเดิม) · ทุกข้อความต้องผ่านผู้ตรวจอนุมัติก่อนส่งลูกค้า · reason ที่ไม่มี Playbook ใช้คำตอบจาก v4
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-48 max-w-xs">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
          <input className={`${input} pl-8`} placeholder="ค้นหา reason / ชื่อเคส / เนื้อหา..." value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex rounded-lg border border-border overflow-hidden text-xs">
          {FILTERS.map(([k, label]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`px-3 py-2 ${filter === k ? "bg-brand text-white" : "bg-surface text-text-muted hover:text-text"}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto">{editable && <Button size="sm" onClick={() => setEdit({ ...EMPTY })}><Plus size={14} className="mr-1" />เพิ่ม Playbook</Button>}</div>
      </div>

      {shownPlay.length === 0 && shownMissing.length === 0 ? (
        <EmptyState icon={BookOpen} title="ไม่พบรายการ" description={rows.length === 0 ? "รัน seed-handoff-playbooks.ts หรือกดเพิ่ม Playbook" : "ลองเปลี่ยนคำค้นหรือตัวกรอง"} />
      ) : (
        <div className="grid gap-2">
          {shownPlay.map((p) => (
            <div key={p.id} className="rounded-xl border border-border bg-surface px-4 py-3 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs text-text">{p.id}</span>
                  {!(p.id in HANDOFF_REASONS) && <Badge tone="neutral">reason ไม่รู้จัก</Badge>}
                  <Badge tone={p.enabled ? "success" : "warning"}>{p.enabled ? "เปิด" : "ปิด (ใช้คำตอบ v4)"}</Badge>
                  <Badge tone={p.fields.length ? "info" : "neutral"}>{p.fields.length ? `LLM เกลาคำ · ${p.fields.length} หัวข้อ` : "ข้อความคงที่"}</Badge>
                </div>
                <div className="text-xs text-text-muted mt-0.5">{p.label}{HANDOFF_REASONS[p.id] ? ` · ${HANDOFF_REASONS[p.id]}` : ""}</div>
                <div className="text-xs text-text mt-1 line-clamp-2 whitespace-pre-line">{p.fields.length ? p.fields.map((f, i) => `${i + 1}. ${f}`).join("  ") : p.fallback_text}</div>
              </div>
              {editable && (
                <div className="flex items-center gap-2 shrink-0">
                  <ToggleSwitch enabled={p.enabled} onChange={() => toggle(p)} />
                  <button onClick={() => setEdit(toDraft(p))} className="w-8 h-8 rounded-md hover:bg-surface-2 flex items-center justify-center" title="แก้ไข" aria-label="แก้ไข">
                    <Pencil size={13} className="text-text-muted" />
                  </button>
                </div>
              )}
            </div>
          ))}
          {shownMissing.map((id) => (
            <div key={id} className="rounded-xl border border-dashed border-border bg-surface-2/50 px-4 py-3 flex items-center gap-3 opacity-70">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs text-text-muted">{id}</span>
                  <Badge tone="neutral">ใช้คำตอบ v4</Badge>
                </div>
                <div className="text-xs text-text-muted mt-0.5">{HANDOFF_REASONS[id]}</div>
              </div>
              {editable && (
                <button onClick={() => setEdit({ ...EMPTY, id, label: HANDOFF_REASONS[id] })}
                  className="shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border text-xs text-text-muted hover:border-brand hover:text-brand">
                  <Plus size={12} />สร้าง
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {edit && (
        <ModalLayer presentation="workspace" className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => setEdit(null)} onBack={() => { if (saving) return false; setEdit(null); return true; }}>
          <div role="dialog" aria-modal="true" aria-label="แก้ไข Case Playbook" className="bg-surface rounded-2xl border border-border shadow-xl w-full max-w-2xl max-h-[88vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-border">
              <div className="text-sm font-semibold text-text">{edit.isNew ? "เพิ่ม Case Playbook" : `แก้ไข ${edit.id}`}</div>
              <button onClick={() => setEdit(null)} className="w-8 h-8 rounded-md hover:bg-surface-2 flex items-center justify-center" aria-label="ปิด"><X size={15} className="text-text-muted" /></button>
            </div>
            <div className="px-5 py-4 space-y-3 overflow-y-auto flex-1 text-xs">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-text-muted block mb-1">เหตุผล (handoff_reason จาก v4)</label>
                  <input className={`${input} font-mono`} value={edit.id} disabled={!edit.isNew} list="handoff-reasons" onChange={(e) => setEdit({ ...edit, id: e.target.value })} />
                  <datalist id="handoff-reasons">{Object.keys(HANDOFF_REASONS).map((r) => <option key={r} value={r} />)}</datalist>
                </div>
                <div>
                  <label className="text-text-muted block mb-1">ชื่อเคส (ส่งให้ LLM เข้าใจบริบท)</label>
                  <input className={input} value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-text-muted block mb-1">หัวข้อที่ต้องขอลูกค้า (1 บรรทัด = 1 หัวข้อ) — ว่าง = ใช้ข้อความคงที่ ไม่เรียก LLM</label>
                <textarea className={`${input} min-h-28`} value={edit.fieldsText} onChange={(e) => setEdit({ ...edit, fieldsText: e.target.value })} />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-text-muted block mb-1">หัวข้อที่เป็นเลขออเดอร์ (ถ้า v4 ได้เลขมาแล้วจะไม่ขอซ้ำ)</label>
                  <select className={input} value={edit.order_field} onChange={(e) => setEdit({ ...edit, order_field: e.target.value })}>
                    <option value="">— ไม่ระบุ —</option>
                    {draftFields.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-text-muted block mb-1">ใจความปิดท้าย</label>
                  <input className={input} value={edit.closing} onChange={(e) => setEdit({ ...edit, closing: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-text-muted block mb-1">แนวน้ำเสียง/รูปแบบที่ต้องการ (ให้ LLM ใช้เกลาคำ — ไม่บังคับ)</label>
                <textarea className={`${input} min-h-16`} value={edit.style_hint} onChange={(e) => setEdit({ ...edit, style_hint: e.target.value })} />
              </div>
              <div>
                <label className="text-text-muted block mb-1">ข้อความคงที่ — ใช้เมื่อไม่มีหัวข้อ หรือ LLM ล้ม (ใช้ ||| แยกเป็นหลายบับเบิล)</label>
                <textarea className={`${input} min-h-36`} value={edit.fallback_text} onChange={(e) => setEdit({ ...edit, fallback_text: e.target.value })} />
              </div>
              <div>
                <label className="text-text-muted block mb-1">ข้อความเมื่อได้เลขออเดอร์ครบแล้ว ไม่เหลือหัวข้อให้ขอ (ไม่บังคับ)</label>
                <textarea className={`${input} min-h-16`} value={edit.ack_text} onChange={(e) => setEdit({ ...edit, ack_text: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-text"><ToggleSwitch enabled={edit.enabled} onChange={() => setEdit({ ...edit, enabled: !edit.enabled })} />เปิดใช้ (ปิด = ใช้คำตอบจาก v4)</label>
            </div>
            <div className="flex justify-end gap-2 px-5 py-3 border-t border-border">
              <Button size="sm" variant="outline" onClick={() => setEdit(null)} disabled={saving}>ยกเลิก</Button>
              <Button size="sm" onClick={save} disabled={saving || !edit.id.trim() || !edit.fallback_text.trim()}>{saving ? "กำลังบันทึก..." : "บันทึก"}</Button>
            </div>
          </div>
        </ModalLayer>
      )}
    </div>
  );
}
