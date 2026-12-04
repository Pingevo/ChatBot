import { createHash } from "node:crypto";
import { isEditableKnowledgeColumn, isKnowledgeTable, isSupabasePublicTable, KNOWLEDGE_PAGE_SIZE, KNOWLEDGE_PAGE_SIZES, type KnowledgeRow } from "../../lib/supabaseKnowledge";
import {
  changeRow, exportRows, importRows, KnowledgeError, listRows, previewImport, readKnowledgeCell, readPublicRows, sourceName, sourceOf,
  type KnowledgeDb,
} from "./supabaseKnowledge";
import { exportWorkbook, IMPORT_MAX_BYTES, readWorkbook } from "./supabaseKnowledgeWorkbook";

type Audit = (detail: Record<string, unknown>) => Promise<void>;

async function boundedRequest(request: Request, limit: number) {
  if (Number(request.headers.get("content-length")) > limit) throw new KnowledgeError("ขนาดข้อมูลเกินกำหนด", 413);
  if (!request.body) throw new KnowledgeError("ไม่พบข้อมูล");
  const reader = request.body.getReader();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        await reader.cancel();
        throw new KnowledgeError("ขนาดข้อมูลเกินกำหนด", 413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Request(request.url, {
    method: request.method, headers: request.headers, body: Uint8Array.from(Buffer.concat(chunks)),
  });
}

export function knowledgeFailure(error: unknown) {
  if (error instanceof KnowledgeError) return Response.json({ detail: error.message }, { status: error.status });
  const code = (error as { code?: string })?.code;
  if (code && ["23502", "23503", "23505", "23514", "22P02", "22003", "22021", "22P05"].includes(code)) {
    return Response.json({ detail: "ข้อมูลขัดกับข้อกำหนดของตาราง กรุณาตรวจข้อมูลและลองอีกครั้ง" }, { status: 422 });
  }
  console.error("[supabase-knowledge] request failed", { code });
  return Response.json({ detail: "ติดต่อฐานข้อมูลหรือประมวลผลคำขอไม่สำเร็จ" }, { status: 503 });
}

export async function handleKnowledgeRequest(request: Request, db: KnowledgeDb, audit: Audit) {
  const params = new URL(request.url).searchParams;
  const table = params.get("table");
  if (!isSupabasePublicTable(table)) throw new KnowledgeError("ไม่พบตารางนี้", 404);
  const action = params.get("action") ?? "list";
  const textFile = params.get("file") ?? "";
  const file = isKnowledgeTable(table) && textFile ? sourceName(textFile) : "";
  if (request.method === "GET") {
    if (action === "export") {
      const rows = isKnowledgeTable(table) ? await exportRows(db, table, file) : (await readPublicRows(db, table)).rows;
      const buffer = await exportWorkbook(table, rows, file);
      const exportName = file || `${table}.xlsx`;
      await audit({ table, action, file: file || null, export_name: exportName, row_count: rows.length });
      const filename = encodeURIComponent(exportName).replaceAll("'", "%27");
      return new Response(Uint8Array.from(buffer), {
        headers: {
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename*=UTF-8''${filename}`,
          "cache-control": "no-store",
        },
      });
    }
    if (action === "cell" && isKnowledgeTable(table)) {
      const value = await readKnowledgeCell(db, table, params.get("id"), params.get("column"));
      return Response.json({ value }, { headers: { "cache-control": "no-store" } });
    }
    if (action !== "list") throw new KnowledgeError("ไม่พบคำสั่งนี้", 404);
    const page = Math.max(1, Math.min(1_000_000, Math.trunc(Number(params.get("page"))) || 1));
    const pageSize = KNOWLEDGE_PAGE_SIZES.find((size) => String(size) === params.get("pageSize")) ?? KNOWLEDGE_PAGE_SIZE;
    const search = (params.get("q") ?? "").trim().slice(0, 300);
    const filter = {
      search, field: params.get("field") ?? undefined, page, pageSize,
      sort: params.get("sort") ?? undefined, direction: params.get("direction") ?? undefined,
    };
    const data = isKnowledgeTable(table) ? await listRows(db, table, { ...filter, file, related: params.get("mode") === "related" })
      : await readPublicRows(db, table, filter);
    return Response.json(data, { headers: { "cache-control": "no-store" } });
  }

  if (!isKnowledgeTable(table)) throw new KnowledgeError("ตารางนี้เปิดให้อ่านอย่างเดียว", 403);
  if (action === "edit-cell" || action === "add" || action === "edit" || action === "delete") {
    const body = await boundedRequest(request, 2 * 1024 * 1024);
    const row: unknown = await body.json().catch(() => null);
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new KnowledgeError("รูปแบบข้อมูลแถวไม่ถูกต้อง");
    const { id, column, value } = row as KnowledgeRow;
    const patchColumn = action === "edit-cell" && typeof column === "string" ? column : undefined;
    if (action === "edit-cell" && (!isEditableKnowledgeColumn(table, patchColumn) || !Object.hasOwn(row, "value"))) {
      throw new KnowledgeError("คอลัมน์หรือค่าไม่ถูกต้อง");
    }
    const saved = await changeRow(db, table, action === "edit-cell" ? "edit" : action,
      patchColumn ? { id, [patchColumn]: value } : row as KnowledgeRow, patchColumn);
    const source = JSON.parse(String(saved.source)) as { file?: unknown } | null;
    await audit({
      table, action, row_id: saved.id, file: typeof source?.file === "string" ? source.file : null,
      ...(patchColumn ? { column: patchColumn } : {}),
    });
    return Response.json(patchColumn ? { value: saved[patchColumn] } : { row: saved });
  }
  if (!["inspect", "preview", "apply"].includes(action)) throw new KnowledgeError("ไม่พบคำสั่งนี้", 404);

  const body = await boundedRequest(request, IMPORT_MAX_BYTES + 65536);
  const form = await body.formData().catch(() => null);
  const upload = form?.get("workbook");
  if (!(upload instanceof File)) throw new KnowledgeError("กรุณาเลือกไฟล์ Excel");
  const uploadedName = sourceName(upload.name);
  const bytes = Buffer.from(await upload.arrayBuffer());
  const workbook = await readWorkbook(table, bytes);
  if (action === "inspect") return Response.json({ files: workbook.files, sourceFile: workbook.sourceFile, uploadedName });
  const target = sourceName(form?.get("target"));
  const selected = sourceName(form?.get("source"));
  if (!workbook.files.includes(selected)) throw new KnowledgeError("ไม่พบชุดข้อมูลนี้ในไฟล์");
  const newSource = selected !== target;
  if (newSource && (!workbook.sourceFile || target !== uploadedName)) {
    throw new KnowledgeError("การเพิ่มชุดใหม่ต้องอัปโหลดไฟล์ชุดเดียวที่มีชื่อตามชื่อใหม่");
  }
  const rows = workbook.rows.filter((row) => sourceOf(row.source) === selected);
  const workbookHash = createHash("sha256").update(uploadedName).update(bytes).digest("hex");
  if (action === "preview") return Response.json(await previewImport(db, table, target, rows, newSource, workbookHash));
  const token = form?.get("token");
  if (typeof token !== "string" || token.length !== 64) throw new KnowledgeError("กรุณาตรวจตัวอย่างและยืนยันก่อนนำเข้า");
  const result = await importRows(db, table, target, rows, token, newSource, workbookHash);
  await audit({ table, action: "import", file: target, upload_name: uploadedName, ...result });
  return Response.json(result);
}
