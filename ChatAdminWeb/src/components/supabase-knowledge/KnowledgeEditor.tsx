"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, Database, Download, FileUp, Maximize2, Plus, Search, Table2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Pagination } from "@/components/ui/Pagination";
import {
  isEditableKnowledgeColumn, isKnowledgeTable, isSupabasePublicTable, KNOWLEDGE_CELL_LIMIT, KNOWLEDGE_PAGE_SIZE, KNOWLEDGE_PAGE_SIZES,
  KNOWLEDGE_TABLES, publicGridColumns, READONLY_PUBLIC_TABLES, type KnowledgeListRow, type KnowledgePageSize,
  type KnowledgeRow, type KnowledgeTable, type SupabasePublicTable,
} from "@/lib/supabaseKnowledge";

type Rows = { rows: KnowledgeListRow[]; total: number; files: string[] };
type Preview = { token: string; before: number; after: number; add: number; edit: number; remove: number };
type WorkbookInfo = { files: string[]; sourceFile: string | null; uploadedName: string };
const inputClass = "min-h-10 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text outline-none focus-visible:ring-2 focus-visible:ring-accent/60";
const EMPTY: Rows = { rows: [], total: 0, files: [] };
const format = new Intl.NumberFormat("th-TH");

function endpoint(table: SupabasePublicTable, action = "list", params: Record<string, string> = {}) {
  return "/api/admin/supabase-knowledge?" + new URLSearchParams({ table, action, ...params }).toString();
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "ดำเนินการไม่สำเร็จ";
}

async function request<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.detail || "ดำเนินการไม่สำเร็จ");
  }
  return { data: await response.json() as T, auditWarning: response.headers.get("x-knowledge-audit-warning") === "1" };
}

function Dialog({ title, close, busy, side, children }: {
  title: string; close: () => void; busy?: boolean; side?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}
      onPointerDown={side ? (event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        pressedBackdrop.current = event.target === event.currentTarget && event.clientX < bounds.left;
      } : undefined}
      onClick={side ? (event) => {
        const outside = pressedBackdrop.current && event.target === event.currentTarget &&
          event.clientX < event.currentTarget.getBoundingClientRect().left;
        pressedBackdrop.current = false;
        if (outside && !busy) close();
      } : undefined}
      className={`border border-border bg-surface p-0 text-text shadow-xl ${side
        ? "fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-2xl overflow-auto backdrop:bg-black/35"
        : "m-auto max-h-[85vh] w-[calc(100%-2rem)] max-w-2xl overflow-auto rounded-xl backdrop:bg-black/55"}`}>
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-surface px-5 py-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Button size="icon" type="button" variant="ghost" aria-label="ปิด" disabled={busy} onClick={close}><X size={18} /></Button>
      </header>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

function Failure({ error }: { error: string }) {
  return error ? <p role="alert" className="rounded-lg border border-error/30 bg-error/10 p-3 text-sm text-text">{error}</p> : null;
}

function RowDialog({ table, action, row, file, close, done }: {
  table: KnowledgeTable; action: "add" | "delete"; row?: KnowledgeRow;
  file: string; close: () => void; done: (text: string, auditWarning: boolean) => void;
}) {
  const { required, optional } = KNOWLEDGE_TABLES[table];
  const [fields, setFields] = useState<Record<string, string>>(() => Object.fromEntries(
    [...required, ...optional].map((column) => {
      const value = row?.[column];
      return [column, Array.isArray(value) ? JSON.stringify(value) :
        typeof value === "string" ? value : column === "source" ? JSON.stringify({ file }, null, 2) : ""];
    }),
  ));
  const [nulls, setNulls] = useState<string[]>(() => optional.filter((column) => row?.[column] == null));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = { add: "เพิ่มแถว", delete: "ลบแถว" }[action];

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const values = Object.fromEntries(Object.entries(fields).map(([column, value]) => [
        column, nulls.includes(column) ? null : column === "item_ids" ? JSON.parse(value) : value,
      ]));
      const { auditWarning } = await request(endpoint(table, action), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "delete" ? { id: row?.id } : { ...values, id: row?.id }),
      });
      done(action === "delete" ? "ลบแถวแล้ว" : "บันทึกข้อมูลแล้ว", auditWarning);
    } catch (error) {
      setError(error instanceof SyntaxError ? "item_ids ต้องเป็น JSON array ของข้อความ" : message(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title={title} close={close} busy={busy}>
      <form onSubmit={save} className="space-y-4">
        <Failure error={error} />
        {row && <p className="text-sm text-text-muted">ID {row.id} · ดัชนีต้นทาง {row.source_index}</p>}
        {action === "delete" ? (
          <p className="wrap-break-word text-sm">ยืนยันการลบ “{row?.name ?? row?.question}” ออกจาก {table}?</p>
        ) : [...required, ...optional].map((column) => {
          const nullable = optional.some((value) => value === column);
          const isNull = nulls.includes(column);
          const id = `field-${column}`;
          return (
            <div key={column} className="space-y-1.5">
              <div className="flex justify-between gap-2">
                <label htmlFor={id} className="font-mono text-sm">{column}</label>
                {nullable && <label className="flex items-center gap-2 text-sm text-text-muted">
                  <input type="checkbox" checked={isNull} onChange={(event) =>
                    setNulls((current) => event.target.checked ? [...current, column] : current.filter((value) => value !== column))
                  } /> ไม่มีค่า (NULL)
                </label>}
              </div>
              <textarea id={id} value={fields[column]} disabled={isNull || busy}
                rows={["source", "answer", "description", "item_ids"].includes(column) ? 4 : 2}
                onChange={(event) => setFields((current) => ({ ...current, [column]: event.target.value }))}
                className={`${inputClass} block w-full disabled:opacity-50`} />
            </div>
          );
        })}
        <footer className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>ยกเลิก</Button>
          <Button type="submit" variant={action === "delete" ? "danger" : "primary"} disabled={busy}>
            {busy ? "กำลังบันทึก…" : action === "delete" ? "ยืนยันลบแถว" : "บันทึก"}
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

function ImportDialog({ table, close, done }: {
  table: KnowledgeTable; close: () => void; done: (text: string, auditWarning: boolean) => void;
}) {
  const [file, setFile] = useState<File>();
  const [info, setInfo] = useState<WorkbookInfo>();
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send(action: "inspect" | "preview" | "apply", upload: File) {
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("workbook", upload);
      body.set("source", source);
      body.set("target", target);
      if (preview) body.set("token", preview.token);
      if (action === "inspect") {
        const { data } = await request<WorkbookInfo>(endpoint(table, action), { method: "POST", body });
        const selected = data.sourceFile ?? (data.files.includes(data.uploadedName) ? data.uploadedName :
          data.files.length === 1 ? data.files[0] : "");
        setInfo(data);
        setSource(selected);
        setTarget(data.sourceFile ? data.uploadedName : selected);
        setFile(upload);
      } else {
        const { data, auditWarning } = await request<Preview>(endpoint(table, action), { method: "POST", body });
        if (action === "preview") setPreview(data);
        else done(`นำเข้า ${format.format(data.after)} แถวแล้ว`, auditWarning);
      }
    } catch (error) {
      setPreview(undefined);
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Import Excel" close={close} busy={busy}>
      <div className="space-y-4">
        <Failure error={error} />
        <p className="text-sm text-text-muted">เลือกไฟล์ .xlsx ที่ Export จากหน้านี้ แล้วตรวจชื่อไฟล์และจำนวนแถวก่อนยืนยัน</p>
        <input aria-label="ไฟล์ Excel" type="file" accept=".xlsx" disabled={busy} className={`${inputClass} w-full`}
          onChange={(event) => {
            const upload = event.target.files?.[0];
            setFile(undefined); setInfo(undefined); setPreview(undefined); setSource(""); setTarget("");
            if (upload) void send("inspect", upload);
          }} />
        {info && <>
          <label className="block space-y-1 text-sm">
            <span>ชุดข้อมูลในไฟล์</span>
            <select className={`${inputClass} block w-full`} value={source} disabled={busy}
              onChange={(event) => { setSource(event.target.value); setTarget(event.target.value); setPreview(undefined); }}>
              <option value="" disabled>เลือกชื่อไฟล์ต้นทาง</option>
              {info.files.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          {source && <label className="block space-y-1 text-sm">
            <span>ชื่อไฟล์ที่จะบันทึกใน Supabase</span>
            <select className={`${inputClass} block w-full`} value={target} disabled={busy}
              onChange={(event) => { setTarget(event.target.value); setPreview(undefined); }}>
              <option value={source}>{source}</option>
              {info.sourceFile && info.uploadedName !== source &&
                <option value={info.uploadedName}>{info.uploadedName} (เพิ่มชุดใหม่)</option>}
            </select>
          </label>}
        </>}
        {preview && <div aria-live="polite" className="space-y-2 rounded-lg border border-border bg-surface-2 p-4 text-sm">
          <p className="font-medium wrap-anywhere">{table} / {target}</p>
          <p>{format.format(preview.before)} แถวเดิม → {format.format(preview.after)} แถวหลังนำเข้า</p>
          <p>เพิ่ม {format.format(preview.add)} · อัปเดต {format.format(preview.edit)} · ลบ {format.format(preview.remove)}</p>
          {preview.remove > 0 && <p className="font-medium text-error">แถวเดิมที่ไม่อยู่ในไฟล์จะถูกลบออกจากชุดนี้</p>}
        </div>}
        <footer className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={close} disabled={busy}>ยกเลิก</Button>
          <Button variant={preview?.remove ? "danger" : "primary"} disabled={busy || !file || !source || !target}
            onClick={() => { if (file) void send(preview ? "apply" : "preview", file); }}>
            {busy ? "กำลังประมวลผล…" : preview ? "ยืนยันนำเข้า" : "ตรวจตัวอย่าง"}
          </Button>
        </footer>
      </div>
    </Dialog>
  );
}


type CellSelection = {
  id: string;
  column: string;
  value: KnowledgeRow[string];
  truncated: boolean;
  anchor: DOMRect;
};

function CellEditor({ table, cell, editable, close, done }: {
  table: SupabasePublicTable; cell: CellSelection; editable: boolean; close: () => void;
  done: (text: string, auditWarning: boolean) => void;
}) {
  const [loaded, setLoaded] = useState(!cell.truncated);
  const [draft, setDraft] = useState(() => Array.isArray(cell.value) ? JSON.stringify(cell.value) : String(cell.value ?? ""));
  const [isNull, setIsNull] = useState(cell.value === null);
  const [original, setOriginal] = useState<string | null>(isNull ? null : draft);
  const [expanded, setExpanded] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const compact = useRef<HTMLDivElement>(null);
  const nullable = isKnowledgeTable(table) && KNOWLEDGE_TABLES[table].optional.some((column) => column === cell.column);

  const dirty = editable && loaded && (isNull ? null : draft) !== original;
  const requestClose = useCallback(() => {
    if (busy || confirmDiscard) return;
    if (dirty) setConfirmDiscard(true);
    else close();
  }, [busy, close, confirmDiscard, dirty]);

  useEffect(() => {
    if (expanded) return;
    const popover = compact.current;
    popover?.showPopover();
    popover?.querySelector<HTMLElement>("textarea:not(:disabled), button:not(:disabled)")?.focus({ preventScroll: true });
  }, [expanded]);

  useEffect(() => {
    if (expanded || confirmDiscard) return;
    const onOutsideClick = (event: MouseEvent) => {
      if (!compact.current || event.composedPath().includes(compact.current)) return;
      if (busy || dirty) {
        event.preventDefault();
        event.stopPropagation();
      }
      requestClose();
    };
    document.addEventListener("click", onOutsideClick, true);
    return () => document.removeEventListener("click", onOutsideClick, true);
  }, [expanded, confirmDiscard, busy, dirty, requestClose]);

  async function load() {
    setBusy(true);
    setError("");
    try {
      const { data } = await request<{ value: KnowledgeRow[string] }>(
        endpoint(table, "cell", { id: cell.id, column: cell.column }),
      );
      const value = Array.isArray(data.value) ? JSON.stringify(data.value) : String(data.value ?? "");
      setDraft(value);
      setOriginal(data.value === null ? null : value);
      setIsNull(data.value === null);
      setLoaded(true);
    } catch (error) {
      setError(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editable || !loaded || busy || confirmDiscard) return;
    setBusy(true);
    setError("");
    try {
      const value = isNull ? null : cell.column === "item_ids" ? JSON.parse(draft) : draft;
      const { auditWarning } = await request(endpoint(table, "edit-cell"), {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: cell.id, column: cell.column, value }),
      });
      done(`บันทึก ${cell.column} แล้ว`, auditWarning);
    } catch (error) {
      setError(error instanceof SyntaxError ? "item_ids ต้องเป็น JSON array ของข้อความหรือ null" : message(error));
    } finally {
      setBusy(false);
    }
  }

  const heading = `${editable ? "แก้ไข" : "ดูค่า"} ${cell.column}`;
  const body = (
    <form onSubmit={save} className="space-y-3" onKeyDown={(event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
    }}>
      <Failure error={error} />
      {!loaded ? (
        <div className="space-y-3 py-1">
          <p className="line-clamp-3 whitespace-pre-wrap break-words text-xs text-text-muted">{draft}…</p>
          <p className="text-sm text-text-muted">ค่านี้ยาวกว่า {format.format(KNOWLEDGE_CELL_LIMIT)} ตัวอักษร</p>
          <Button type="button" variant="outline" onClick={() => void load()} disabled={busy}>
            {busy ? "กำลังโหลด…" : "โหลดค่าทั้งหมด"}
          </Button>
        </div>
      ) : <>
        {expanded && <p className="text-sm text-text-muted">แถว {cell.id}</p>}
        {nullable && editable && <label className="flex items-center gap-2 text-xs text-text-muted">
          <input type="checkbox" checked={isNull} disabled={busy} onChange={(event) => setIsNull(event.target.checked)} /> ไม่มีค่า (NULL)
        </label>}
        <textarea aria-label={cell.column} value={isNull && !editable ? "NULL" : draft}
          disabled={busy || (isNull && editable)} readOnly={!editable}
          onChange={(event) => setDraft(event.target.value)}
          className={`${inputClass} block w-full resize-y font-mono ${expanded ? "h-[calc(100dvh-14rem)] min-h-44" : "h-36"}`} />
      </>}
      <footer className="flex items-center justify-end gap-2 border-t border-border pt-3">
        {loaded && !expanded && <Button type="button" size="icon" variant="ghost" aria-label="ขยายตัวแก้ไข"
          className="mr-auto" disabled={busy} onClick={() => setExpanded(true)}><Maximize2 size={16} /></Button>}
        <Button type="button" size="sm" variant="outline" onClick={requestClose} disabled={busy}>{editable ? "ยกเลิก" : "ปิด"}</Button>
        {loaded && editable && <Button type="submit" size="sm" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึก"}</Button>}
      </footer>
    </form>
  );

  const width = Math.min(360, window.innerWidth - 16);
  const left = Math.max(8, Math.min(cell.anchor.left, window.innerWidth - width - 8));
  const top = Math.max(8, Math.min(cell.anchor.bottom + 4, window.innerHeight - 310));
  return (
    <>
      {expanded ? <Dialog title={heading} close={requestClose} busy={busy} side>{body}</Dialog> :
        <div ref={compact} popover="manual" role="dialog" aria-label={heading}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              requestClose();
            }
          }}
          style={{ width, left, top }}
          className="fixed inset-auto m-0 max-h-[calc(100dvh-16px)] overflow-auto rounded-lg border border-border bg-surface p-3 text-text shadow-xl">
          <h2 className="mb-2 truncate text-sm font-semibold">{heading}</h2>
          {body}
        </div>}
      {confirmDiscard && <Dialog title="ทิ้งการแก้ไขหรือไม่?" close={() => setConfirmDiscard(false)}>
        <p className="text-sm text-text-muted">ค่าที่แก้ไขใน {cell.column} ยังไม่ได้บันทึก</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirmDiscard(false)}>แก้ไขต่อ</Button>
          <Button type="button" variant="danger" onClick={close}>ทิ้งการแก้ไข</Button>
        </div>
      </Dialog>}
    </>
  );
}

function TableWorkspace({ table, pageSize, changePageSize }: {
  table: SupabasePublicTable; pageSize: KnowledgePageSize; changePageSize: (size: KnowledgePageSize) => void;
}) {
  const columns = publicGridColumns(table);
  const editable = isKnowledgeTable(table);
  const identity = editable ? ["id"] : READONLY_PUBLIC_TABLES[table].keys;
  const [result, setResult] = useState<Rows>(EMPTY);
  const [file, setFile] = useState("");
  const [search, setSearch] = useState("");
  const [searchField, setSearchField] = useState("");
  const [related, setRelated] = useState(true);
  const [composing, setComposing] = useState(false);
  const relatedSearch = table === "bot_faqs" && !searchField && related;
  const [query, setQuery] = useState({ text: "", field: "", related: table === "bot_faqs" });
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ field: string; direction: "asc" | "desc" }>();
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dialog, setDialog] = useState<{ action: "add" | "delete" | "import"; row?: KnowledgeRow }>();
  const [cell, setCell] = useState<CellSelection>();
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (composing) return;
    const text = search.trim();
    if (query.text === text && query.field === searchField && query.related === relatedSearch) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setPage(1);
      setQuery({ text, field: searchField, related: relatedSearch });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [composing, search, searchField, relatedSearch, query]);

  useEffect(() => {
    const controller = new AbortController();
    request<Rows>(endpoint(table, "list", {
      file, q: query.text, field: query.field, mode: query.related ? "related" : "text",
      page: String(page), pageSize: String(pageSize), sort: sort?.field ?? "", direction: sort?.direction ?? "",
    }), { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setResult(data);
        const lastPage = Math.max(1, Math.ceil(data.total / pageSize));
        if (page > lastPage) { setPage(lastPage); return; }
        if (file && !data.files.includes(file)) setFile("");
        setError("");
        setLoading(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setResult(EMPTY);
        setError(message(error));
        setLoading(false);
      });
    return () => controller.abort();
  }, [table, file, query, page, pageSize, reload, sort]);

  async function download() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(endpoint(table, "export", { file }), { cache: "no-store" });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.detail ?? "Export ไม่สำเร็จ");
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file || `${table}.xlsx`;
      anchor.click();
      if (response.headers.get("x-knowledge-audit-warning") === "1") {
        setNotice("สร้างไฟล์ Export แล้ว แต่บันทึกประวัติแอดมินไม่สำเร็จ");
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setError(message(error));
    } finally {
      setExporting(false);
    }
  }

  function onDone(text: string, auditWarning: boolean) {
    setDialog(undefined);
    setCell(undefined);
    setNotice(auditWarning ? text + " แต่บันทึกประวัติแอดมินไม่สำเร็จ" : text);
    setLoading(true);
    setReload((current) => current + 1);
  }

  return (
    <div className="min-w-0 overflow-hidden bg-surface">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Table2 size={16} aria-hidden className="text-text-muted" />
        <h2 className="font-mono text-sm font-semibold">public.{table}</h2>
        {!editable && <span className="rounded border border-border px-2 py-0.5 text-xs text-text-muted">อ่านอย่างเดียว</span>}
      </header>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-4">
        <form role="search" className="flex flex-1 flex-wrap items-end gap-2" onSubmit={(event) => event.preventDefault()}>
          <label className="w-40 max-w-full space-y-1 text-xs text-text-muted">
            <span>ค้นหาในคอลัมน์</span>
            <select className={`${inputClass} w-full`} value={searchField}
              onChange={(event) => setSearchField(event.target.value)}>
              <option value="">ทุกช่อง</option>
              {columns.map((column) => <option key={column} value={column}>{column}</option>)}
            </select>
          </label>
          <label className="min-w-44 flex-1 space-y-1 text-xs text-text-muted">
            <span>ค้นหาในตาราง</span>
            <span className="relative block">
              <Search size={15} className="pointer-events-none absolute top-3 left-3" />
              <input className={`${inputClass} w-full pl-9`} type="search" value={search}
                onChange={(event) => setSearch(event.target.value)}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={(event) => { setSearch(event.currentTarget.value); setComposing(false); }}
                maxLength={300} placeholder="ชื่อ รุ่น หรือข้อความ" />
            </span>
          </label>
          {table === "bot_faqs" && !searchField && <label className="flex min-h-10 items-center gap-2 text-xs text-text-muted">
            <input type="checkbox" checked={related} onChange={(event) => setRelated(event.target.checked)} />
            รวมคำถามใกล้เคียง
          </label>}
          {editable && <label className="w-48 max-w-full space-y-1 text-xs text-text-muted">
            <span>ไฟล์ต้นทาง</span>
            <select className={`${inputClass} w-full`} value={file}
              onChange={(event) => { setLoading(true); setFile(event.target.value); setPage(1); }}>
              <option value="">ทุกไฟล์</option>
              {result.files.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>}
        </form>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void download()} disabled={exporting || loading} title={file ? `Export ${file}` : "Export ทั้งตาราง"}>
            <Download size={16} /> {exporting ? "กำลัง Export…" : "Export"}
          </Button>
          {editable && <>
            <Button variant="outline" onClick={() => setDialog({ action: "import" })}><FileUp size={16} /> Import</Button>
            <Button onClick={() => setDialog({ action: "add" })}><Plus size={16} /> เพิ่มแถว</Button>
          </>}
        </div>
      </div>
      {(error || notice) && <div className="space-y-2 px-4 pt-4">
        <Failure error={error} />
        {notice && <p role="status" className="text-sm text-text">{notice}</p>}
      </div>}
      <div className="relative max-h-[62vh] overflow-auto" tabIndex={0} role="region" aria-label={table} aria-busy={loading}>
        <table className="w-full min-w-max border-separate border-spacing-0 text-left text-sm">
          <thead className="sticky top-0 z-10 bg-surface-2">
            <tr>
              {editable && <th scope="col" className="border-b border-border px-3 py-3">จัดการ</th>}
              {columns.map((column) => {
                const direction = sort?.field === column ? sort.direction : undefined;
                const SortIcon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowDownUp;
                return (
                  <th scope="col" key={column}
                    aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
                    className="border-b border-border p-0 font-mono text-xs">
                    <button type="button" aria-label={`เรียงตาม ${column}`}
                      className="flex w-full items-center justify-between gap-2 px-3 py-3 text-left hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent"
                      onClick={() => {
                        setLoading(true);
                        setPage(1);
                        setSort({ field: column, direction: direction === "asc" ? "desc" : "asc" });
                      }}>
                      {column}
                      <SortIcon size={13} aria-hidden className={direction ? "shrink-0 text-accent" : "shrink-0 text-text-muted"} />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading || !result.rows.length ? <tr><td colSpan={columns.length + (editable ? 1 : 0)}
              className="px-4 py-9 text-center text-text-muted">{loading ? "กำลังโหลดข้อมูล…" : error ? "โหลดตารางไม่สำเร็จ" : "ไม่พบข้อมูล"}</td></tr> :
              result.rows.map((row) => <tr key={JSON.stringify(identity.map((column) => row[column]))} className="even:bg-surface-1 hover:bg-surface-2">
                {editable && <td className="border-b border-border px-2 py-1">
                  <div className="flex">
                    <Button size="icon" variant="ghost" aria-label={`ลบแถว ${row.id}`}
                      onClick={() => setDialog({ action: "delete", row })}><Trash2 size={14} /></Button>
                  </div>
                </td>}
                {columns.map((column) => {
                  const value = row[column];
                  const truncated = row.truncated_fields?.includes(column) ?? false;
                  const text = Array.isArray(value) ? JSON.stringify(value) : String(value ?? "");
                  const content = value === null ? <span className="font-mono text-xs text-text-muted">NULL</span> : text;
                  const canEdit = editable && isEditableKnowledgeColumn(table, column);
                  const rowId = identity.map((key) => row[key]).join(" / ");
                  const open = (target: HTMLElement) => setCell({
                    id: rowId, column, value, truncated, anchor: target.getBoundingClientRect(),
                  });
                  return <td key={column} className="max-w-64 border-b border-border">
                    <button type="button"
                      aria-label={`${canEdit ? "แก้ไข" : "ดูค่า"} ${column} แถว ${rowId}`}
                      className="block w-full max-w-64 cursor-text truncate px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-accent"
                      onDoubleClick={(event) => open(event.currentTarget)}
                      onClick={(event) => { if (event.detail === 0) open(event.currentTarget); }}>
                      {content}{truncated ? "…" : ""}
                    </button>
                  </td>;
                })}
              </tr>)}
          </tbody>
        </table>
      </div>
      <footer className="flex min-h-12 flex-wrap items-center justify-between gap-1 border-t border-border px-4">
        <p className="text-xs text-text-muted">
          {result.total > 0 ? `${format.format((page - 1) * pageSize + 1)}–${format.format(Math.min(page * pageSize, result.total))} จาก ` : ""}
          {format.format(result.total)} แถว
        </p>
        <div className="flex flex-wrap items-center gap-x-3">
          <label className="flex items-center gap-2 text-xs text-text-muted">
            แถวต่อหน้า
            <select className={`${inputClass} min-h-8 py-1`} value={pageSize} onChange={(event) => {
              const size = KNOWLEDGE_PAGE_SIZES.find((size) => size === Number(event.target.value));
              if (!size || size === pageSize) return;
              setLoading(true); setPage(1); changePageSize(size);
            }}>
              {KNOWLEDGE_PAGE_SIZES.map((size) => <option key={size} value={size}>{format.format(size)}</option>)}
            </select>
          </label>
          <Pagination page={page} totalPages={Math.ceil(result.total / pageSize)} responsive
            onChange={(next) => { if (next !== page) { setLoading(true); setPage(next); } }} />
        </div>
      </footer>
      {cell && <CellEditor key={`${cell.id}:${cell.column}`} table={table} cell={cell} editable={editable && isEditableKnowledgeColumn(table, cell.column)}
        close={() => setCell(undefined)} done={onDone} />}
      {editable && (dialog?.action === "import" ? <ImportDialog table={table} close={() => setDialog(undefined)} done={onDone} /> :
        dialog && <RowDialog table={table} action={dialog.action} row={dialog.row} file={file}
          close={() => setDialog(undefined)} done={onDone} />)}
    </div>
  );
}

const publicTables = [
  ...Object.keys(KNOWLEDGE_TABLES),
  ...Object.keys(READONLY_PUBLIC_TABLES),
].filter(isSupabasePublicTable);

export function KnowledgeEditor() {
  const [table, setTable] = useState<SupabasePublicTable>("bot_faqs");
  const [pageSize, setPageSize] = useState<KnowledgePageSize>(KNOWLEDGE_PAGE_SIZE);
  return (
    <section className="mx-auto w-full min-w-0 max-w-[1800px] space-y-4 px-4 py-6 md:px-7">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-lg border border-border bg-surface text-accent"><Database size={21} /></span>
        <h1 className="text-2xl font-semibold tracking-tight text-text">ข้อมูล Supabase</h1>
      </header>
      <div className="grid min-w-0 overflow-hidden rounded-xl border border-border bg-surface md:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="ตาราง Supabase" className="hidden border-r border-border bg-surface-1 md:block">
          <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">ตาราง public</h2>
          <ul className="space-y-0.5 p-2">
            {publicTables.map((name) => (
              <li key={name}>
                <button type="button" aria-current={table === name ? "true" : undefined} onClick={() => setTable(name)}
                  title={name} className={`flex w-full items-center gap-2 rounded-md border-l-2 px-2 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-accent ${table === name
                    ? "border-accent bg-surface-2 font-semibold text-text" : "border-transparent text-text-muted hover:bg-surface-2 hover:text-text"}`}>
                  <Table2 size={15} className="shrink-0" aria-hidden />
                  <span className="min-w-0 truncate font-mono text-xs">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <label className="flex items-center gap-3 border-b border-border p-3 text-sm md:hidden">
          ตาราง public
          <select className={`${inputClass} min-w-0 flex-1`} value={table} onChange={(event) => {
            if (isSupabasePublicTable(event.target.value)) setTable(event.target.value);
          }}>
            {publicTables.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <TableWorkspace key={table} table={table} pageSize={pageSize} changePageSize={setPageSize} />
      </div>
    </section>
  );
}
