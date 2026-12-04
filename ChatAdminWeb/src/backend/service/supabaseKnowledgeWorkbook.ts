import ExcelJS from "exceljs";
import { fromBuffer } from "yauzl";
import { isKnowledgeTable, knowledgeColumns, READONLY_PUBLIC_TABLES, type KnowledgeRow, type KnowledgeTable, type SupabasePublicTable } from "../../lib/supabaseKnowledge";
import { KnowledgeError, sourceName, sourceOf } from "./supabaseKnowledge";

export const IMPORT_MAX_BYTES = 12 * 1024 * 1024;
const MAX_UNCOMPRESSED = 80 * 1024 * 1024;
const MAX_ROWS = 25000;
const FORMAT = "ChatAdminWeb Supabase 1";
const MARK = "⟦Supabase⟧";
const CELL_SIZE = 15000;
const XML_SENSITIVE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffe\uffff]/;

function inspectArchive(buffer: Buffer) {
  return new Promise<void>((resolve, reject) => {
    fromBuffer(buffer, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error) return reject(error);
      let total = 0;
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry) => {
        total += entry.uncompressedSize;
        if (zip.entryCount > 100 || total > MAX_UNCOMPRESSED || entry.fileName.endsWith(".bin")) {
          zip.close();
          reject(new KnowledgeError("ไฟล์ Excel มีขนาดใหญ่หรือมีรูปแบบที่ไม่รองรับ"));
          return;
        }
        if (entry.uncompressedSize === 0) return zip.readEntry();
        zip.openReadStream(entry, (error, stream) => {
          if (error) {
            zip.close();
            return reject(error);
          }
          stream.on("error", (error) => {
            zip.close();
            reject(error);
          });
          stream.on("end", () => zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}

export async function exportWorkbook(table: SupabasePublicTable, rows: KnowledgeRow[], sourceFile: string) {
  const workbook = new ExcelJS.Workbook();
  const data = workbook.addWorksheet(table, { views: [{ state: "frozen", ySplit: 1 }] });
  const editable = isKnowledgeTable(table);
  if (editable) workbook.addWorksheet("Template", { state: "hidden" }).addRow([FORMAT, table, sourceFile || null]);
  const continuation = workbook.addWorksheet("Long values");
  const columns = editable ? knowledgeColumns(table) : READONLY_PUBLIC_TABLES[table].columns;
  data.addRow(columns).font = { bold: true };
  continuation.addRow([editable ? "id" : "excel_row", "column", "part", "value"]);
  columns.forEach((column, index) => {
    data.getColumn(index + 1).width = ["answer", "description", "source"].includes(column) ? 52 : 24;
  });
  for (const row of rows) {
    const continuationId = editable ? row.id : data.rowCount + 1;
    data.addRow(columns.map((column) => {
      const value = row[column];
      if (value === null || value === undefined) return null;
      let text = Array.isArray(value) ? JSON.stringify(value) : value;
      if (typeof text !== "string") return text;
      if (text === "") return MARK + "empty";
      if (XML_SENSITIVE.test(text)) {
        text = MARK + "escaped:" + JSON.stringify(text).replace(
          /[\u007f-\u009f\ufffe\uffff]/g, (character) => "\\u" + character.charCodeAt(0).toString(16).padStart(4, "0"),
        );
      }
      else if (text.startsWith(MARK)) text = MARK + text;
      if (text.length > CELL_SIZE) {
        let start = 0;
        let part = 1;
        while (start < text.length) {
          let end = Math.min(start + CELL_SIZE, text.length);
          const last = text.charCodeAt(end - 1);
          if (last >= 0xd800 && last <= 0xdbff && end < text.length) end--;
          continuation.addRow([continuationId, column, part++, text.slice(start, end)]);
          start = end;
        }
        return MARK + "long";
      }
      return text;
    }));
  }
  if (continuation.rowCount === 1) continuation.state = "hidden";
  data.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(data.rowCount, 1), column: columns.length } };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

export async function readWorkbook(table: KnowledgeTable, buffer: Buffer) {
  if (buffer.length > IMPORT_MAX_BYTES) throw new KnowledgeError("ไฟล์ Excel ต้องมีขนาดไม่เกิน 12 MB", 413);
  const workbook = new ExcelJS.Workbook();
  try {
    await inspectArchive(buffer);
    const input = Uint8Array.from(buffer).buffer;
    await workbook.xlsx.load(input);
  } catch (error) {
    if (error instanceof KnowledgeError) throw error;
    throw new KnowledgeError("เปิดไฟล์ Excel ไม่ได้ กรุณาใช้ไฟล์ที่ Export จากหน้านี้");
  }
  const data = workbook.getWorksheet(table);
  const metadata = workbook.getWorksheet("Template");
  const continuation = workbook.getWorksheet("Long values");
  const cell = (value: ExcelJS.CellValue) => {
    if (value == null || typeof value === "string" || typeof value === "number") return value ?? null;
    throw new KnowledgeError("ไฟล์มีสูตรหรือเซลล์รูปแบบที่ไม่รองรับ");
  };
  if (!data || !metadata || !continuation || metadata.getCell("A1").value !== FORMAT ||
      metadata.getCell("B1").value !== table || workbook.worksheets.length !== 3 ||
      data.rowCount > MAX_ROWS + 1 || continuation.rowCount > MAX_ROWS * 3 || metadata.rowCount !== 1 || metadata.columnCount > 3) {
    throw new KnowledgeError("เทมเพลตไม่ตรงกับตาราง หรือมีจำนวนแถวเกินขีดจำกัด");
  }
  const fileCell = cell(metadata.getCell("C1").value);
  const sourceFile = fileCell === null ? null : sourceName(fileCell);
  const columns = knowledgeColumns(table);
  if (data.columnCount !== columns.length || !columns.every((name, index) => data.getCell(1, index + 1).value === name)) {
    throw new KnowledgeError("ชื่อหรือลำดับคอลัมน์ไม่ตรงกับไฟล์ Export");
  }
  if (continuation.columnCount !== 4 || !["id", "column", "part", "value"].every((name, index) =>
    continuation.getCell(1, index + 1).value === name)) {
    throw new KnowledgeError("หัวคอลัมน์ในชีต Long values ไม่ถูกต้อง");
  }
  const parts = new Map<string, string[]>();
  continuation.eachRow((row, number) => {
    if (number === 1) return;
    const [id, column, part, text] = [1, 2, 3, 4].map((index) => cell(row.getCell(index).value));
    const key = JSON.stringify([id, column]);
    const values = parts.get(key) ?? [];
    if (typeof id !== "string" || typeof column !== "string" || !columns.includes(column) ||
        part !== values.length + 1 || typeof text !== "string") {
      throw new KnowledgeError("ข้อมูลในชีต Long values ไม่ถูกต้อง");
    }
    values.push(text);
    parts.set(key, values);
  });
  const rows: KnowledgeRow[] = [];
  data.eachRow((row, number) => {
    if (number === 1) return;
    try {
      const id = cell(row.getCell(1).value);
      if (id !== null && typeof id !== "string") throw new KnowledgeError("เก็บ ID เป็นข้อความเพื่อรักษาเลขครบทุกหลัก");
      const values: KnowledgeRow = {};
      columns.forEach((column, index) => {
        let value = cell(row.getCell(index + 1).value);
        if (value === MARK + "long") {
          const pieces = parts.get(JSON.stringify([id, column]));
          if (!pieces) throw new KnowledgeError(`ไม่พบข้อมูลเต็มของ ${column}`);
          value = pieces.join("");
        }
        if (value === MARK + "empty") {
          value = "";
        } else if (typeof value === "string" && value.startsWith(MARK + MARK)) {
          value = value.slice(MARK.length);
        } else if (typeof value === "string" && value.startsWith(MARK + "escaped:")) {
          const decoded: unknown = JSON.parse(value.slice(MARK.length + "escaped:".length));
          if (typeof decoded !== "string") throw new KnowledgeError("ข้อความหลายบรรทัดไม่ถูกต้อง");
          value = decoded;
        }
        if (column === "item_ids" && value !== null) {
          const ids: unknown = JSON.parse(String(value));
          if (!Array.isArray(ids) || !ids.every((id) => id === null || typeof id === "string")) {
            throw new KnowledgeError("item_ids ต้องเป็น JSON array ของข้อความหรือ null");
          }
          values[column] = ids;
        } else {
          values[column] = value;
        }
      });
      sourceOf(values.source);
      rows.push(values);
    } catch (error) {
      const detail = error instanceof KnowledgeError ? error.message : "รูปแบบ JSON ไม่ถูกต้อง";
      throw new KnowledgeError(`Excel แถวที่ ${number}: ${detail}`);
    }
  });
  if (!rows.length) throw new KnowledgeError("ไฟล์ต้องมีข้อมูลอย่างน้อยหนึ่งแถว");
  const files = [...new Set(rows.map((row) => sourceOf(row.source)))].sort();
  if (sourceFile && (files.length !== 1 || files[0] !== sourceFile)) {
    throw new KnowledgeError("source.file ในไฟล์ไม่ตรงกับเทมเพลตของชุดข้อมูล");
  }
  return { sourceFile, files, rows };
}
