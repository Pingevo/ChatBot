// /persona — ตั้งชื่อตัวแทนบอท (persona) ของแต่ละร้านในเครือ
//
// Schema แบบเรียบง่ายตามที่ user ยืนยัน:
//   - ร้านละ 1 persona (shopname + platform = key)
//   - ตั้งชื่อและสำนวน V4 ของร้าน
//   - ถ้าไม่ได้ตั้ง → chatbot ใช้ "ชื่อร้าน" แบบเดิม (default behavior)
//
// บุคลิกหลักของ Legacy ยังอยู่ใน SYSTEM_INSTRUCTION ส่วนกลาง
// V4 รับค่าบุคลิกของร้านในแต่ละคำขอ
"use client";
import { useState, useEffect, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Loading } from "@/components/ui/Loading";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Avatar } from "@/components/ui/Avatar";
import { PlatformIcon } from "@/components/ui/PlatformIcon";
import { PageShell } from "@/components/ui/PageShell";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import { ModalLayer } from "@/components/ui/ModalLayer";
import {
  Bot, Plus, Pencil, Trash2, X, Search, Store, Globe, ChevronDown, Save, MessageSquare,
  PanelRightClose, PanelRightOpen, FileText,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { personaService, type ShopPersonaRow, type PersonaPlatform } from "@/lib/services";
import { toast, useToastError } from "@/components/ui/Toast";
import { confirm } from "@/components/ui/ConfirmDialog";
import { api } from "@/lib/apiClient";

import { DEFAULT_PERSONA_STYLE, type PersonaStyle } from "@/lib/personaStyle";

interface FormState extends PersonaStyle {
  shopname: string;
  platform: PersonaPlatform;
  bot_name: string;
  notes: string;
}

const emptyForm: FormState = {
  ...DEFAULT_PERSONA_STYLE,
  shopname: "",
  platform: "shopee",
  bot_name: "",
  notes: "",
};

function personaForm(row: ShopPersonaRow): FormState {
  return {
    shopname: row.shopname,
    platform: row.platform,
    bot_name: row.bot_name,
    notes: row.notes || "",
    persona_text: row.persona_text ?? row.notes ?? "",
    friendliness: row.friendliness ?? DEFAULT_PERSONA_STYLE.friendliness,
    detail_level: row.detail_level ?? DEFAULT_PERSONA_STYLE.detail_level,
    length: row.length ?? DEFAULT_PERSONA_STYLE.length,
    voice: row.voice ?? DEFAULT_PERSONA_STYLE.voice,
  };
}

interface PersonaPromptSection {
  heading: string;
  text: string;
  note?: string;
}

function buildPersonaPromptSections(form: FormState): PersonaPromptSection[] {
  const friendliness = Math.max(0, Math.min(100, Math.round(form.friendliness)));
  const detailLevel = Math.max(0, Math.min(100, Math.round(form.detail_level)));
  const botName = form.bot_name.trim().slice(0, 80) || "ผู้ช่วยร้าน";
  const personaText = form.persona_text.trim().slice(0, 2000);

  const tone = friendliness < 25 ? "เป็นทางการ สุภาพ และเว้นระยะตามกาลเทศะ" :
    friendliness < 50 ? "สุภาพ เป็นมิตร และไม่สนิทสนมเกินไป" :
      friendliness < 75 ? "เป็นกันเองและอบอุ่น คุยเหมือนพนักงานที่พร้อมช่วยเหลือ" :
        "เป็นกันเองมาก อบอุ่น เห็นใจลูกค้า ใช้คำพูดเป็นธรรมชาติ ไม่ฝืนเล่นมุกหรือใช้อีโมจิเกินจำเป็น";
  const detail = detailLevel < 34 ? "กระชับที่สุด ตอบตรงคำถามใน 1–3 ประโยค แต่ต้องครอบคลุมทุก need" :
    detailLevel < 67 ? "ให้รายละเอียดพอดี ตอบครบทุก need พร้อมเหตุผลหรือจุดเด่นที่เกี่ยวข้อง" :
      "อธิบายละเอียดเป็นลำดับ เพิ่มบริบทที่ช่วยตัดสินใจ โดยไม่พูดซ้ำหรือเติมข้อมูลนอกหลักฐาน";
  const lengthInstructions = {
    short: "ตอบกระชับ 1–3 ประโยค ตอบทุกประเด็นที่ลูกค้าถาม หากเป็นขั้นตอนหรือเทียบหลายรุ่นให้ใช้พื้นที่เท่าที่จำเป็น",
    medium: "ตอบความยาวปานกลาง อธิบายเหตุผลหรือจุดเด่นที่เกี่ยวข้องโดยไม่ยืดเยื้อ",
    long: "ตอบละเอียดขึ้นพร้อมเหตุผลและรายละเอียดที่เกี่ยวข้อง จัดเป็นย่อหน้าหรือรายการเมื่อช่วยให้อ่านง่าย",
  }[form.length];
  const voice = form.voice === "female"
    ? "ใช้รูปแบบคำลงท้ายแบบหญิง เช่น ค่ะ/คะ ให้ถูกบริบท ไม่ต้องลงท้ายทุกประโยค"
    : "ใช้รูปแบบคำลงท้ายแบบชาย เช่น ครับ อย่างเป็นธรรมชาติ ไม่ต้องลงท้ายทุกประโยค";

  return [
    { heading: "ชื่อตัวแทน", text: `ชื่อที่ใช้แทนตัวเองคือ ${botName}` },
    {
      heading: "บุคลิกจากผู้ดูแล",
      text: `บุคลิกที่ผู้ดูแลร้านกำหนด: ${personaText}`,
      note: personaText ? undefined : "ยังไม่ได้ใส่ข้อความเพิ่ม ส่วนนี้จึงว่างใน prompt",
    },
    { heading: "ความเป็นกันเอง", text: `ระดับความเป็นกันเอง ${friendliness}/100: ${tone}` },
    { heading: "ความยาวคำตอบ", text: lengthInstructions },
    { heading: "ระดับรายละเอียด", text: `ระดับรายละเอียด ${detailLevel}/100: ${detail}` },
    { heading: "คำลงท้าย", text: voice },
    {
      heading: "ขอบเขตของ Persona",
      text: "หากลูกค้าขอรูปแบบหรือความยาวเป็นพิเศษ ให้ทำตาม; persona กำหนดเพียงสไตล์ ห้ามเปลี่ยนข้อเท็จจริงหรือเติมข้อมูลนอก SOURCE",
    },
  ];
}

const answerLengths = [
  { value: "short", label: "สั้น" },
  { value: "medium", label: "พอดี" },
  { value: "long", label: "ยาว" },
] as const;

const ALL_PLATFORMS: { value: PersonaPlatform; label: string }[] = [
  { value: "shopee", label: "Shopee" },
  { value: "tiktok", label: "TikTok" },
  { value: "lazada", label: "Lazada" },
];

interface ShopOption {
  shopname: string;
  platform: PersonaPlatform;
}

export default function PersonaPage() {
  const { catchError } = useToastError();
  const [rows, setRows] = useState<ShopPersonaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filterPlatform, setFilterPlatform] = useState<PersonaPlatform | "all">("all");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ShopPersonaRow | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [previewPanelOpen, setPreviewPanelOpen] = useState(true);
  const [previewTab, setPreviewTab] = useState<"prompt" | "example">("prompt");
  const [allShops, setAllShops] = useState<ShopOption[]>([]);
  const [showPlatformDd, setShowPlatformDd] = useState(false);
  const [saving, setSaving] = useState(false);

  // โหลด shopname จาก product catalog ผ่าน server API
  useEffect(() => {
    api()
      .get<{ shops: string[] }>("/catalog/shops")
      .then((r) => {
        const shops: ShopOption[] = (r.data.shops || []).map((s) => ({
          shopname: s,
          platform: "shopee" as PersonaPlatform,
        }));
        setAllShops(shops);
      })
      .catch((e) => {
        catchError(e, "โหลดรายชื่อร้านไม่สำเร็จ");
        setAllShops([]);
      });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await personaService.list({
        platform: filterPlatform === "all" ? undefined : filterPlatform,
        search: search || undefined,
      });
      setRows(data);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [filterPlatform, search]);

  useEffect(() => { load(); }, [load]);

  function openCreate() {
    setEditing(null);
    setForm(emptyForm);
    setPreviewPanelOpen(true);
    setPreviewTab("prompt");
    setShowForm(true);
  }

  function openEdit(row: ShopPersonaRow) {
    setEditing(row);
    setForm(personaForm(row));
    setPreviewPanelOpen(true);
    setPreviewTab("prompt");
    setShowForm(true);
  }

  async function handleSave() {
    if (!form.shopname.trim() || !form.bot_name.trim()) {
      toast.error("ต้องระบุร้านและชื่อตัวแทน");
      return;
    }
    const { shopname, platform, ...fields } = form;
    const values = { ...fields, bot_name: fields.bot_name.trim(), notes: fields.notes.trim() };
    setSaving(true);
    try {
      if (editing) {
        // แก้ persona เดิมผ่าน persona_id
        await personaService.patch(editing.persona_id, values);
        toast.success(`แก้ไข "${form.bot_name}" ของร้าน ${form.shopname} แล้ว`);
      } else {
        // สร้างใหม่ใช้ POST (upsert)
        await personaService.upsert({
          shopname: shopname.trim(),
          platform,
          ...values,
        });
        toast.success(`ตั้ง "${form.bot_name}" เป็นตัวแทนร้าน ${form.shopname} แล้ว`);
      }
      setShowForm(false);
      await load();
    } catch (err) {
      catchError(err, "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(row: ShopPersonaRow) {
    const newState = !row.enabled;
    const ok = await confirm.ask({
      title: newState ? "เปิดใช้งาน?" : "ปิดใช้งาน?",
      message: `"${row.bot_name}" — ${newState ? "จะใช้งานได้" : "จะไม่ใช้งาน"} ต้องการจะ${newState ? "เปิด" : "ปิด"}จริงๆ ใช่ไหมคะ?`,
      confirmText: newState ? "เปิดใช้งาน" : "ปิดใช้งาน",
    });
    if (!ok) return;
    try {
      await personaService.toggle(row.persona_id, newState);
      toast.success(`${newState ? "เปิด" : "ปิด"} "${row.bot_name}" แล้ว`);
      await load();
    } catch (err) {
      catchError(err, "เปลี่ยนสถานะไม่สำเร็จ");
    }
  }

  async function handleDelete(row: ShopPersonaRow) {
    const yes = await confirm.ask({
      title: `ลบตัวแทน "${row.bot_name}"?`,
      message: `หลังลบ บอทของร้าน ${row.shopname} จะกลับไปใช้ "ชื่อร้าน" แบบเดิม (ไม่มีชื่อตัวแทน)`,
      confirmText: "ลบ",
      variant: "danger",
    });
    if (!yes) return;
    try {
      await personaService.delete(row.persona_id);
      toast.success(`ลบ "${row.bot_name}" ของร้าน ${row.shopname} แล้ว`);
      await load();
    } catch (err) {
      catchError(err, "ลบไม่สำเร็จ");
    }
  }

  // กรองร้านที่ยังไม่มี persona สำหรับ dropdown ตอนสร้างใหม่ (ป้องกัน duplicate)
  const availableShops = useMemo(() => {
    const existing = new Set(rows.map((r) => `${r.shopname}|${r.platform}`));
    return allShops.filter((s) => !existing.has(`${s.shopname}|${s.platform}`));
  }, [allShops, rows]);

  const platformLabel = (p: PersonaPlatform) => ALL_PLATFORMS.find((x) => x.value === p)?.label || p;

  const canSave = !saving && form.shopname.trim() && form.bot_name.trim() &&
    (!editing || JSON.stringify(form) !== JSON.stringify(personaForm(editing)));
  const ending = form.voice === "female" ? "ค่ะ" : "ครับ";
  const questionEnding = form.voice === "female" ? "คะ" : "ครับ";
  const tone = form.friendliness < 35 ? "เป็นทางการ" : form.friendliness < 70 ? "สุภาพ เป็นมิตร" : "อบอุ่น เป็นกันเอง";
  const promptSections = useMemo(() => buildPersonaPromptSections(form), [form]);
  const isDraftPreview = !editing || JSON.stringify(form) !== JSON.stringify(personaForm(editing));

  return (
    <PageShell
      icon={Bot}
      title="ตัวแทนร้าน"
      helpHref="/help#persona"
      subtitle="ตั้งชื่อและปรับสำนวนคำตอบของบอท V4 แยกตามร้านและแพลตฟอร์ม"
      actions={
        <Button onClick={openCreate} disabled={availableShops.length === 0} size="sm" className="phone-mobile-add-hidden">
          <Plus size={14} className="mr-1" />
          เพิ่ม persona
        </Button>
      }
      mobileAddActions={[
        { label: "เพิ่ม persona", icon: <Plus size={17} />, onSelect: openCreate, disabled: availableShops.length === 0 },
      ]}
      filterBarBelow
      contentClassName="p-4 sm:p-6"
      filterBar={
        <>
          <div className="flex items-center gap-2 mt-4 flex-wrap">
            <div className="relative w-full sm:w-72">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-subtle" />
              <input
                type="text"
                placeholder="ค้นหาด้วยชื่อร้านหรือชื่อตัวแทน..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-11 pl-8 pr-3 rounded-lg border border-border bg-surface text-xs text-text placeholder:text-text-subtle focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand/40"
              />
            </div>

            {/* Platform filter dropdown */}
            <div className="relative">
              <button
                onClick={() => setShowPlatformDd(!showPlatformDd)}
                className="h-11 px-2.5 rounded-lg border border-border bg-surface text-xs text-text flex items-center gap-1.5 hover:bg-surface"
              >
                <Globe size={12} className="text-text-subtle" />
                {filterPlatform === "all" ? "ทุกแพลตฟอร์ม" : platformLabel(filterPlatform)}
                <ChevronDown size={12} className="text-text-subtle" />
              </button>
              {showPlatformDd && (
                <div className="absolute top-full left-0 mt-1 z-10 w-44 rounded-lg border border-border bg-surface shadow-lg">
                  <button
                    onClick={() => { setFilterPlatform("all"); setShowPlatformDd(false); }}
                    className="w-full text-left px-3 py-3 text-xs hover:bg-surface-2 rounded-t-lg"
                  >ทุกแพลตฟอร์ม</button>
                  {ALL_PLATFORMS.map((p) => (
                    <button
                      key={p.value}
                      onClick={() => { setFilterPlatform(p.value); setShowPlatformDd(false); }}
                      className="w-full text-left px-3 py-3 text-xs hover:bg-surface-2"
                    >{p.label}</button>
                  ))}
                </div>
              )}
            </div>

            <span className="text-xs text-text-subtle ml-auto">{rows.length} ร้าน</span>
          </div>
        </>
      }
    >
      {/* Content */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <Loading size={32} />
            <p className="text-sm text-text-subtle">กำลังโหลด...</p>
          </div>
        ) : rows.length === 0 ? (
          <>
            <EmptyState
              icon={Bot as LucideIcon}
              title="ยังไม่มี persona ของร้าน"
              description="เลือกเพิ่ม persona เพื่อตั้งชื่อและสำนวนของบอทสำหรับร้าน"
            />
            <div className="flex justify-center mt-4">
              <Button className="phone-mobile-add-hidden" onClick={openCreate} disabled={availableShops.length === 0}>
                <Plus size={16} className="mr-1" />
                เพิ่ม persona
              </Button>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {rows.map((row) => (
              <div
                key={row.persona_id}
                className={`rounded-xl border bg-surface p-4 transition-shadow hover:shadow-md ${
                  row.enabled ? "border-border" : "border-border opacity-60"
                }`}
              >
                <div className="flex items-start gap-3">
                  <Avatar name={row.bot_name} size={40} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-text truncate">{row.bot_name}</h3>
                      <Badge tone={row.enabled ? "brand" : "neutral"}>
                        {row.enabled ? "เปิดใช้" : "ปิดใช้"}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-text-subtle mt-1">
                      <Store size={12} />
                      <span className="truncate">{row.shopname}</span>
                      <PlatformIcon platform={row.platform} size={12} />
                      <span>{platformLabel(row.platform)}</span>
                    </div>
                    {(row.persona_text ?? row.notes) && (
                      <p className="text-xs text-text-subtle mt-2 line-clamp-2">{row.persona_text ?? row.notes}</p>
                    )}
                  </div>
                </div>
                <div className="mt-3 pt-3 border-t border-border flex items-center justify-between">
                  <span className="text-[11px] text-text-subtle">
                    แก้ล่าสุด {new Date(row.updated_at).toLocaleDateString("th-TH")}
                  </span>
                  <div className="flex items-center gap-2">
                    {/* toggle switch แบบ knowledge base */}
                    <ToggleSwitch
                      enabled={row.enabled}
                      onChange={() => handleToggle(row)}
                    />
                    <button
                      onClick={() => openEdit(row)}
                      title="แก้ไข"
                      aria-label="แก้ไข"
                      className="p-1.5 rounded hover:bg-surface text-text-subtle hover:text-text"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={() => handleDelete(row)}
                      title="ลบ"
                      aria-label="ลบ"
                      className="p-1.5 rounded hover:bg-surface text-vibrant-coral/70 hover:text-vibrant-coral"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

      {/* Inline form modal */}
      {showForm && (
        <ModalLayer presentation="workspace" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onBack={() => setShowForm(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="persona-form-title" className="flex max-h-[calc(100dvh-2rem)] w-full max-w-6xl flex-col rounded-xl border border-border bg-surface">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between gap-3">
              <div>
                <h2 id="persona-form-title" className="text-lg font-semibold text-text">
                  {editing ? "แก้ไขบุคลิกบอท" : "ตั้งบุคลิกบอทของร้าน"}
                </h2>
                <p className="mt-1 text-sm text-text-muted">กำหนดว่าบอทจะแนะนำตัวและคุยกับลูกค้าอย่างไร</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewPanelOpen((open) => !open)}
                  aria-controls="persona-preview-panel"
                  aria-expanded={previewPanelOpen}
                  aria-label={previewPanelOpen ? "ซ่อนแผง preview" : "เปิดแผง preview"}
                  title={previewPanelOpen ? "ซ่อนแผง preview" : "เปิดแผง preview"}
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-text-muted transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {previewPanelOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
                  <span className="hidden sm:inline">{previewPanelOpen ? "ซ่อน preview" : "แสดง preview"}</span>
                </button>
                <button data-audit-control="cancel_form" onClick={() => setShowForm(false)} title="ปิด" aria-label="ปิด" className="rounded-lg p-2 text-text-subtle transition-colors hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-brand">
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="mobile-workspace-body min-h-0 overflow-y-auto overscroll-contain">
              <div className={`grid ${previewPanelOpen ? "lg:grid-cols-[minmax(0,1.1fr)_minmax(22rem,0.9fr)]" : "grid-cols-1"}`}>
                <div className="min-w-0 space-y-5 px-5 py-5 sm:px-6">
                  {!editing && (
                    <>
                      {/* เลือกร้าน (เฉพาะตอนสร้างใหม่) */}
                      <label className="block text-sm font-medium text-text">
                        ร้านค้า
                        <select
                          value={form.shopname ? `${form.platform}:${form.shopname}` : ""}
                          onChange={(e) => {
                            const shop = availableShops.find((option) => `${option.platform}:${option.shopname}` === e.target.value);
                            setForm({ ...form, shopname: shop?.shopname ?? "", platform: shop?.platform ?? "shopee" });
                          }}
                          className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-brand"
                        >
                          <option value="">เลือกร้าน…</option>
                          {availableShops.map((shop) => (
                            <option key={`${shop.platform}:${shop.shopname}`} value={`${shop.platform}:${shop.shopname}`}>{shop.shopname}</option>
                          ))}
                        </select>
                      </label>

                      {/* Platform (disabled — ใช้จากร้านที่เลือก) */}
                      <div>
                        <label className="block text-sm font-medium text-text mb-1.5">แพลตฟอร์ม</label>
                        <div className="h-10 px-3 rounded-lg border border-border bg-surface text-sm text-text-subtle flex items-center gap-2">
                          <PlatformIcon platform={form.platform} size={14} />
                          {platformLabel(form.platform)}
                        </div>
                      </div>
                    </>
                  )}

                  {editing && (
                    <div className="rounded-lg bg-surface p-3 text-sm">
                      <div className="flex items-center gap-2 text-text-subtle">
                        <Store size={14} />
                        <span>{editing.shopname}</span>
                        <PlatformIcon platform={editing.platform} size={12} />
                        <span>{platformLabel(editing.platform)}</span>
                      </div>
                    </div>
                  )}

                  {/* bot_name */}
                  <Input
                    label="ชื่อตัวแทนบอท"
                    placeholder="เช่น พิม, น้ำหวาน, มะยม"
                    value={form.bot_name}
                    onChange={(e) => setForm({ ...form, bot_name: e.target.value })}
                    maxLength={80}
                  />
                  <label className="block text-sm font-medium text-text">
                    บุคลิกและสำนวน
                    <textarea
                      value={form.persona_text}
                      onChange={(e) => setForm({ ...form, persona_text: e.target.value })}
                      maxLength={2000}
                      rows={3}
                      placeholder="เช่น คุยแบบพนักงานร้านที่เป็นกันเอง ใช้คำง่าย ๆ"
                      className="mt-1.5 block w-full resize-y rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-relaxed text-text focus-visible:outline-2 focus-visible:outline-brand"
                    />
                    <span className="mt-1 block text-right text-xs tabular-nums text-text-muted">{form.persona_text.length}/2000</span>
                  </label>

                  <div className="space-y-4 border-t border-border pt-4">
                    {([
                      ["friendliness", "ความเป็นกันเอง", "เป็นทางการ", "เป็นกันเอง"],
                      ["detail_level", "ระดับรายละเอียด", "เฉพาะใจความ", "อธิบายครบ"],
                    ] as const).map(([key, label, min, max]) => (
                      <label key={key} className="block text-sm font-medium text-text">
                        <span className="flex items-center justify-between gap-2">
                          {label}
                          <span className="text-xs tabular-nums text-text-muted">{form[key]}/100</span>
                        </span>
                        <input
                          type="range" min={0} max={100} value={form[key]}
                          onChange={(e) => setForm({ ...form, [key]: e.target.valueAsNumber })}
                          className="my-1.5 block h-7 w-full cursor-pointer accent-brand focus-visible:outline-2 focus-visible:outline-brand"
                        />
                        <span className="flex justify-between text-xs font-normal text-text-muted"><span>{min}</span><span>{max}</span></span>
                      </label>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-sm font-medium text-text">
                      ความยาวคำตอบ
                      <select value={form.length} onChange={(e) => setForm({ ...form, length: e.target.value as PersonaStyle["length"] })} className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-brand">
                        {answerLengths.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-text">
                      คำลงท้าย
                      <select value={form.voice} onChange={(e) => setForm({ ...form, voice: e.target.value as PersonaStyle["voice"] })} className="mt-1.5 h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text focus-visible:outline-2 focus-visible:outline-brand">
                        <option value="male">ครับ</option>
                        <option value="female">ค่ะ / คะ</option>
                      </select>
                    </label>
                  </div>

                  {/* notes */}
                  <Input
                    label="หมายเหตุ (ไม่บังคับ)"
                    placeholder="เช่น เปิดใช้ชั่วคราว หรือ เปลี่ยนเป็นชื่ออื่นในเทศกาล..."
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    maxLength={200}
                  />
                </div>

                  <aside id="persona-preview-panel" hidden={!previewPanelOpen} className="min-w-0 border-t border-border bg-surface-2 px-5 py-5 sm:px-6 lg:border-l lg:border-t-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                          {previewTab === "prompt" ? <FileText size={17} aria-hidden="true" /> : <MessageSquare size={17} aria-hidden="true" />}
                        </span>
                        <div>
                          <h3 className="text-base font-semibold leading-6 text-text">
                            {previewTab === "prompt" ? "ส่วน Persona ใน prompt" : "ตัวอย่างคำตอบ"}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-text-muted">
                            {previewTab === "prompt"
                              ? "ส่วน Persona ที่ V4 ประกอบเข้า prompt; ข้อมูลของแต่ละคำถามแสดงด้านล่าง"
                              : "ข้อความจำลองตามค่าที่กรอก คำตอบจริงขึ้นกับข้อมูลของแต่ละคำถาม"}
                          </p>
                        </div>
                      </div>
                      <span className="rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-text-muted">
                        {isDraftPreview ? "ตัวอย่างจากค่าที่ยังกรอก" : "ค่าที่บันทึกไว้"}
                      </span>
                    </div>

                    <div role="group" aria-label="รูปแบบ preview Persona" className="mt-5 inline-flex rounded-lg border border-border bg-surface p-1">
                      <button
                        type="button"
                        id="persona-prompt-tab-label"
                        aria-pressed={previewTab === "prompt"}
                        aria-controls="persona-prompt-tab"
                        onClick={() => setPreviewTab("prompt")}
                        className={`rounded-md px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand ${previewTab === "prompt" ? "bg-brand text-white shadow-sm" : "text-text-muted hover:bg-surface-2 hover:text-text"}`}
                      >
                        Prompt Persona
                      </button>
                      <button
                        type="button"
                        id="persona-example-tab-label"
                        aria-pressed={previewTab === "example"}
                        aria-controls="persona-example-tab"
                        onClick={() => setPreviewTab("example")}
                        className={`rounded-md px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand ${previewTab === "example" ? "bg-brand text-white shadow-sm" : "text-text-muted hover:bg-surface-2 hover:text-text"}`}
                      >
                        ตัวอย่างคำตอบ
                      </button>
                    </div>

                      <div id="persona-prompt-tab" role="region" aria-labelledby="persona-prompt-tab-label" hidden={previewTab !== "prompt"} className="mt-5">
                        {editing?.enabled === false && (
                          <p role="note" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs leading-relaxed text-text">
                            Persona นี้ปิดใช้งานอยู่ ระบบจึงไม่ส่งบล็อกนี้ให้ V4
                          </p>
                        )}
                        <div className="space-y-4">
                          {promptSections.map((section) => (
                            <section key={section.heading} className="border-b border-border/70 pb-3.5 last:border-b-0 last:pb-0">
                              <h4 className="text-xs font-semibold text-text-subtle">{section.heading}</h4>
                              <p className="mt-1.5 break-words whitespace-pre-wrap text-sm leading-7 text-text">
                                {section.text || <span className="text-text-muted">—</span>}
                              </p>
                              {section.note && <p className="mt-1 text-xs leading-relaxed text-text-muted">{section.note}</p>}
                            </section>
                          ))}
                        </div>

                        <details className="mt-5 rounded-lg border border-border bg-surface">
                          <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium text-text-muted hover:text-text focus-visible:outline-2 focus-visible:outline-brand">
                            ดูข้อความ Persona แบบต่อเนื่อง
                          </summary>
                          <pre className="overflow-x-auto whitespace-pre-wrap break-words border-t border-border px-3 py-3 text-xs leading-relaxed text-text">{`PERSONA: ${promptSections.map(({ text }) => text).join("; ")}`}</pre>
                        </details>

                        <div className="mt-5 border-t border-border pt-4">
                          <h4 className="text-sm font-semibold text-text">ข้อมูลที่เติมตามแต่ละคำถาม</h4>
                          <p className="mt-1.5 text-xs leading-relaxed text-text-muted">ส่วนต่อไปนี้เปลี่ยนตามบทสนทนาและข้อมูลที่ค้นพบในแต่ละคำขอ</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {["INTENT", "TOPIC NEEDS", "PRODUCTS", "HISTORY", "CUSTOMER", "SOURCE"].map((name) => (
                              <span key={name} className="rounded-md border border-border bg-surface px-2 py-1 font-mono text-[10px] tracking-wide text-text-subtle">{name}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div id="persona-example-tab" role="region" aria-labelledby="persona-example-tab-label" hidden={previewTab !== "example"} className="mt-5 space-y-5">
                        <div className="flex justify-end">
                          <p className="max-w-[90%] rounded-2xl rounded-br-md bg-surface px-4 py-3 text-sm leading-6 text-text shadow-sm">
                            ช่วยแนะนำสินค้าให้หน่อยได้ไหม
                          </p>
                        </div>
                        <div className="flex items-start gap-3">
                          <Avatar name={form.bot_name.trim() || "ผู้ช่วยร้าน"} size={34} />
                          <div className="min-w-0 flex-1">
                            <p className="mb-2 break-words text-xs font-medium text-text-muted">{form.bot_name.trim() || "ผู้ช่วยร้าน"}</p>
                            <p className="rounded-2xl rounded-tl-md border border-border bg-surface px-4 py-3 text-sm leading-7 text-text">
                              {form.friendliness < 35 ? `ยินดีให้คำแนะนำ${ending} รบกวนแจ้งรูปแบบการใช้งาน${ending}` : form.friendliness < 70 ? `ยินดีช่วยเลือก${ending} อยากใช้สินค้าแบบไหน${questionEnding}` : `ได้เลย${ending} เล่าให้ฟังได้เลยว่าอยากใช้แบบไหน`}
                              {form.length !== "short" && ` ถ้ามีงบในใจ แจ้งได้เลย${ending}`}
                              {form.detail_level >= 67 && ` จะช่วยเทียบตัวเลือกให้ตรงกับการใช้งาน${ending}`}
                              {form.length === "long" && ` บอกสิ่งที่ให้ความสำคัญที่สุดด้วยก็ได้${ending}`}
                            </p>
                          </div>
                        </div>
                        <p className="border-t border-border pt-4 text-xs leading-relaxed text-text-muted">
                          {tone} · {answerLengths.find(({ value }) => value === form.length)?.label} · ลงท้ายด้วย {ending} — ตัวอย่างนี้เป็นข้อความจำลอง ไม่ใช่คำตอบที่สร้างจากโมเดล
                        </p>
                      </div>
                  </aside>
              </div>
            </div>

            <div className="mobile-workspace-actions px-5 py-4 border-t border-border flex items-center justify-end gap-2">
              <Button variant="ghost" data-audit-control="cancel_form" onClick={() => setShowForm(false)}>ยกเลิก</Button>
              <Button onClick={handleSave} disabled={!canSave}>
                <Save size={16} className="mr-1" />
                {saving ? "กำลังบันทึก..." : "บันทึก"}
              </Button>
            </div>
          </div>
        </ModalLayer>
      )}
    </PageShell>
  );
}
