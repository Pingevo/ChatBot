import { createHash } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  KNOWLEDGE_CELL_LIMIT, KNOWLEDGE_CELL_PREVIEW, KNOWLEDGE_PAGE_SIZE, KNOWLEDGE_TABLES,
  isEditableKnowledgeColumn, knowledgeColumns, READONLY_PUBLIC_TABLES, type KnowledgeListRow, type KnowledgePageSize,
  type KnowledgeRow, type KnowledgeTable, type ReadonlyPublicTable,
} from "../../lib/supabaseKnowledge";

export class KnowledgeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

type Query = <T extends Record<string, unknown>>(sql: string, args?: unknown[]) => Promise<{ rows: T[] }>;
export interface KnowledgeDb {
  query: Query;
  transaction: <T>(run: (tx: Pick<KnowledgeDb, "query">) => Promise<T>) => Promise<T>;
}

let pool: Pool | undefined;
export function connectKnowledge(): KnowledgeDb {
  const connectionString = process.env.SUPABASE_KNOWLEDGE_DATABASE_URL;
  if (!connectionString) throw new KnowledgeError("เซิร์ฟเวอร์ยังไม่ได้ตั้งค่าการเชื่อมต่อ Supabase", 503);
  pool ??= new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000, statement_timeout: 30000 });
  const dbPool = pool;
  return {
    query: <T extends Record<string, unknown>>(sql: string, args?: unknown[]) => dbPool.query<T>(sql, args),
    transaction: async (run) => {
      const client: PoolClient = await dbPool.connect();
      try {
        await client.query("BEGIN");
        const result = await run({ query: <T extends Record<string, unknown>>(sql: string, args?: unknown[]) => client.query<T>(sql, args) });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

export function sourceName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim() ||
      value.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(value) || !value.toLowerCase().endsWith(".xlsx")) {
    throw new KnowledgeError("ชื่อไฟล์ต้นทางต้องเป็นชื่อไฟล์ .xlsx");
  }
  return value;
}

export function sourceOf(value: unknown): string {
  if (typeof value !== "string") throw new KnowledgeError("กรุณาระบุ source เป็น JSON");
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new KnowledgeError("source ต้องเป็น JSON ที่ถูกต้อง");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new KnowledgeError("source ต้องเป็น JSON object");
  }
  return sourceName((parsed as { file?: unknown }).file);
}

function bigintId(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value) && (value.length < 19 || value <= "9223372036854775807");
}

function rowValues(table: KnowledgeTable, row: KnowledgeRow, column?: string): KnowledgeRow {
  const fields: KnowledgeRow = {};
  const { required, optional } = KNOWLEDGE_TABLES[table];
  for (const field of required) {
    if (column && column !== field) continue;
    const value = row[field];
    if (typeof value !== "string" || value.includes("\0")) throw new KnowledgeError(`กรุณาระบุ ${field} เป็นข้อความ`);
    fields[field] = value;
  }
  if (!column || column === "source") sourceOf(fields.source);
  for (const field of optional) {
    if (column && column !== field) continue;
    const value = row[field] ?? null;
    if (value !== null && (field === "item_ids" ? !Array.isArray(value) || !value.every((item) => item === null || (typeof item === "string" &&
      /^(0|-?[1-9][0-9]{0,18})$/.test(item) && BigInt(item) >= BigInt("-9223372036854775808") &&
      BigInt(item) <= BigInt("9223372036854775807"))) : typeof value !== "string" || value.includes("\0"))) {
      throw new KnowledgeError(`รูปแบบ ${field} ไม่ถูกต้อง`);
    }
    if (field === "category" && typeof value === "string" && value !== value.toLowerCase()) {
      throw new KnowledgeError("category ต้องเป็นตัวพิมพ์เล็ก");
    }
    fields[field] = value;
  }
  return fields;
}

function selectColumns(table: KnowledgeTable, columns = knowledgeColumns(table)): string {
  return columns.map((column) => {
    if (column === "item_ids") return "item_ids::text[] AS item_ids";
    if (column === "source" || column === "id") return `${column}::text AS ${column}`;
    return column;
  }).join(", ");
}

const searchSegmenter = new Intl.Segmenter("th", { granularity: "word" });

function searchRanking(search: string, value: string, related = false) {
  const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");
  const compact = search.toLowerCase().replace(/\s/g, "");
  const normalized = "regexp_replace(lower(" + value + "), '[[:space:]]', '', 'g')";
  const letters = Array.from(compact);
  const near = new Set<string>();
  if (letters.length >= 5 && letters.length <= 32 && /^[\p{L}\p{M}\p{N}]+$/u.test(compact)) {
    let prefix = "";
    letters.forEach((letter, i) => {
      const suffix = letters.slice(i + 1).join("");
      near.add(prefix + suffix);
      near.add(prefix + "_" + suffix);
      near.add(prefix + "_" + letter + suffix);
      if (i + 1 < letters.length && letter !== letters[i + 1]) {
        near.add(prefix + letters[i + 1] + letter + letters.slice(i + 2).join(""));
      }
      prefix += letter;
    });
    near.add(compact + "_");
  }
  const segmented = related ? search.toLowerCase().replace(/([a-z0-9])(?=\p{Script=Thai})|(\p{Script=Thai})(?=[a-z0-9])/gu, "$1$2 ") : "";
  const terms = related ? [...new Set(
    [...searchSegmenter.segment(segmented)]
      .filter(({ isWordLike, segment }) => isWordLike && segment.length >= 2)
      .map(({ segment }) => segment),
  )].slice(0, 20) : [];
  const anchors = terms.filter((word) => /^[a-z0-9][a-z0-9-]{2,}$/.test(word));
  const score = [
    "WHEN $1 = '' THEN 2",
    "WHEN " + value + " ILIKE ('%' || $1 || '%') THEN 1000",
    "WHEN $4 <> '' AND " + normalized + " LIKE ('%' || $4 || '%') THEN 1000",
  ];
  if (related) {
    score.push("WHEN EXISTS (SELECT FROM unnest($7::text[]) t WHERE strpos(lower(" + value + "), t) > 0) THEN 100 + " +
      "(SELECT coalesce(sum(CASE WHEN strpos(lower(question), t) > 0 THEN 3 " +
      "WHEN strpos(lower(answer), t) > 0 THEN 1 ELSE 0 END), 0) FROM unnest($6::text[]) t)");
    score.push("WHEN (SELECT count(*) FROM unnest($6::text[]) t WHERE strpos(lower(" + value + "), t) > 0) " +
      ">= greatest(1, (cardinality($6::text[]) + 1) / 2) THEN 3 + " +
      "(SELECT count(*) FROM unnest($6::text[]) t WHERE strpos(lower(" + value + "), t) > 0)");
  }
  score.push("WHEN cardinality($5::text[]) > 0 AND " + normalized + " LIKE ANY($5::text[]) THEN 1", "ELSE 0");
  return {
    expression: "CASE " + score.join(" ") + " END",
    args: [escapeLike(compact), [...near].map((pattern) => "%" + pattern + "%"), ...(related ? [terms, anchors] : [])],
    pattern: escapeLike(search),
    threshold: related ? "(CASE WHEN max_score >= 100 AND cardinality($7::text[]) > 0 THEN 100 ELSE 1 END)"
      : "(CASE WHEN max_score >= 2 THEN 2 ELSE 1 END)",
  };
}

type ColumnSort = { sort?: string; direction?: string };

function listOrder(columns: readonly string[], sort: ColumnSort | undefined, fallback: string, idColumn?: string) {
  if (!sort?.sort) return `score DESC, ${fallback}`;
  const column = columns.find((name) => name === sort.sort);
  const direction = sort.direction === "asc" ? "ASC" : sort.direction === "desc" ? "DESC" : null;
  if (!column || !direction) throw new KnowledgeError("คอลัมน์หรือทิศทางการเรียงไม่ถูกต้อง");
  const selected = column === "id" && idColumn ? idColumn : column;
  return `${selected} ${direction} NULLS LAST, ${fallback}`;
}

export async function listRows(db: KnowledgeDb, table: KnowledgeTable, filter: ColumnSort & {
  search: string; field?: string; file: string; page: number; pageSize?: KnowledgePageSize; related?: boolean;
}) {
  const { search, field, file, page, pageSize = KNOWLEDGE_PAGE_SIZE } = filter;
  const sourceFields = table === "bot_products" ? ["source::text", "brand_source"] : ["source->>'file'"];
  const fields = [...KNOWLEDGE_TABLES[table].search, ...sourceFields, "id::text", "source_index::text",
    "ownership.shop_name", "ownership.platform_name"];
  const joinedColumns = ["shop_name", "platform_name"];
  const columns = [...knowledgeColumns(table), ...joinedColumns];
  const selected = columns.find((column) => column === field);
  const order = listOrder(columns, filter, "sort_id", "sort_id");
  if (field && !selected) throw new KnowledgeError("คอลัมน์ค้นหาไม่อยู่ในตารางนี้");
  const searchValue = selected
    ? `${joinedColumns.includes(selected) ? "ownership." : ""}${selected}::text`
    : `concat_ws(' ', ${fields.join(", ")})`;
  const related = table === "bot_faqs" && !selected && filter.related === true;
  const topicText = "concat_ws(' ', question, answer)";
  const ranking = searchRanking(search, related ? topicText : searchValue, related);
  const topicFilter = related ? `
      AND (cardinality($7::text[]) = 0
        OR EXISTS (SELECT FROM unnest($7::text[]) term WHERE strpos(lower(${topicText}), term) > 0)
        OR NOT EXISTS (
          SELECT FROM public.bot_faqs candidate
          CROSS JOIN unnest($7::text[]) term
          WHERE ($2 = '' OR candidate.source->>'file' = $2)
            AND strpos(lower(concat_ws(' ', candidate.question, candidate.answer)), term) > 0
        ))` : "";
  const editable = knowledgeColumns(table).slice(2);
  const overLimit = (column: string) => `length(${column}::text) > ${KNOWLEDGE_CELL_LIMIT}`;
  const cells = editable.map((column) => `CASE WHEN ${overLimit(column)}
    THEN to_jsonb(left(${column}::text, ${KNOWLEDGE_CELL_PREVIEW})) ELSE to_jsonb(${column}) END AS ${column}`);
  const longFields = editable.map((column) => `CASE WHEN ${overLimit(column)} THEN '${column}' END`);
  const { rows } = await db.query<{ rows: KnowledgeListRow[]; total: number; files: string[] }>(
    `WITH ownership AS (
      SELECT f.file_name, min(s.shop_name) AS shop_name, min(p.name) AS platform_name
      FROM public.shop_files f
      JOIN public.shopnames s ON (f.s_id, f.shop_id) = (s.s_id, s.shop_id)
      JOIN public.platforms p ON s.p_id = p.p_id
      GROUP BY f.file_name
      HAVING count(DISTINCT (s.s_id, p.p_id)) = 1
    ), scored AS (
      SELECT ${selectColumns(table)}, id AS sort_id, ownership.shop_name, ownership.platform_name,
        ${ranking.expression} AS score
      FROM public.${table}
      LEFT JOIN ownership ON source->>'file' = ownership.file_name
      WHERE ($2 = '' OR source->>'file' = $2)${topicFilter}
    ), ranked AS (
      SELECT *, max(score) OVER () AS max_score FROM scored WHERE score > 0
    ), matching AS (
      SELECT * FROM ranked WHERE score >= ${ranking.threshold}
    ), visible AS (
      SELECT id, source_index, shop_name, platform_name, ${cells.join(", ")},
        row_number() OVER (ORDER BY ${order}) AS page_order,
        array_remove(ARRAY[${longFields.join(", ")}], NULL::text) AS truncated_fields
      FROM matching ORDER BY page_order LIMIT $3 OFFSET ${related ? "$8" : "$6"}
    )
    SELECT (SELECT count(*)::int FROM matching) AS total,
      coalesce((SELECT jsonb_agg(to_jsonb(visible) - 'page_order' ORDER BY page_order) FROM visible), '[]') AS rows,
      ARRAY(SELECT DISTINCT source->>'file' FROM public.${table} WHERE source->>'file' IS NOT NULL ORDER BY 1) AS files`,
    [ranking.pattern, file, pageSize, ...ranking.args, (page - 1) * pageSize],
  );
  return rows[0];
}

export async function readPublicRows(db: KnowledgeDb, table: ReadonlyPublicTable, filter?: ColumnSort & {
  search: string; field?: string; page: number; pageSize: KnowledgePageSize;
}) {
  const { keys, columns } = READONLY_PUBLIC_TABLES[table];
  const selected = columns.find((column) => column === filter?.field);
  if (filter?.field && !selected) throw new KnowledgeError("คอลัมน์ค้นหาไม่อยู่ในตารางนี้");
  const searchValue = selected ? `${selected}::text` : `concat_ws(' ', ${columns.join(", ")})`;
  const ranking = searchRanking(filter?.search ?? "", searchValue);
  const pageSize = filter?.pageSize ?? null;
  const offset = filter ? (filter.page - 1) * filter.pageSize : 0;
  const order = listOrder(columns, filter, keys.join(", "));
  const values = columns.flatMap((column) => [`'${column}'`, `${column}::text`]).join(", ");
  const { rows } = await db.query<{ rows: KnowledgeListRow[]; total: number; files: string[] }>(
    `WITH scored AS (
      SELECT ${columns.join(", ")}, ${ranking.expression} AS score FROM public.${table}
    ), ranked AS (
      SELECT *, max(score) OVER () AS max_score FROM scored WHERE score > 0
    ), matching AS (
      SELECT * FROM ranked WHERE score >= ${ranking.threshold}
    ), visible AS (
      SELECT * FROM matching ORDER BY ${order} LIMIT $2 OFFSET $3
    )
    SELECT (SELECT count(*)::int FROM matching) AS total,
      coalesce((SELECT jsonb_agg(jsonb_build_object(${values}) ORDER BY ${order}) FROM visible), '[]') AS rows,
      ARRAY[]::text[] AS files`,
    [ranking.pattern, pageSize, offset, ...ranking.args],
  );
  return rows[0];
}

export async function readKnowledgeCell(db: KnowledgeDb, table: KnowledgeTable, id: unknown, column: unknown) {
  if (!bigintId(id) || !isEditableKnowledgeColumn(table, column)) throw new KnowledgeError("แถวหรือคอลัมน์ไม่ถูกต้อง");
  const { rows } = await db.query<KnowledgeRow>(
    `SELECT ${selectColumns(table, [column])} FROM public.${table} WHERE id = $1`, [id],
  );
  if (!rows[0]) throw new KnowledgeError("ไม่พบแถวนี้ กรุณาโหลดข้อมูลใหม่", 404);
  return rows[0][column];
}

export async function exportRows(db: KnowledgeDb, table: KnowledgeTable, file: string) {
  return (await db.query<KnowledgeRow>(
    `SELECT ${selectColumns(table)} FROM public.${table} WHERE ($1 = '' OR source->>'file' = $1) ORDER BY ${table}.id`,
    [file],
  )).rows;
}

const columnType: Record<string, string> = { source: "jsonb", item_ids: "bigint[]" };

export async function changeRow(
  db: KnowledgeDb, table: KnowledgeTable, action: "add" | "edit" | "delete", row: KnowledgeRow, column?: string,
) {
  if (action !== "add" && !bigintId(row.id)) throw new KnowledgeError("รหัสแถวไม่ถูกต้อง");
  if (column !== undefined && (action !== "edit" || !isEditableKnowledgeColumn(table, column) ||
      !Object.hasOwn(row, column))) throw new KnowledgeError("คอลัมน์หรือค่าไม่ถูกต้อง");
  const fields = action === "delete" ? {} : rowValues(table, row, column);
  const names = Object.keys(fields);
  const args = Object.values(fields);
  const bindings = names.map((name, i) => `$${i + 1}::${columnType[name] ?? "text"}`);
  const returning = `RETURNING ${selectColumns(table, column ? [...new Set(["id", "source", column])] : undefined)}`;
  const relation = `public.${table}`;
  const result = await db.transaction(async (tx) => {
    await tx.query(`LOCK TABLE ${relation} IN SHARE ROW EXCLUSIVE MODE`);
    if (action === "delete") return tx.query<KnowledgeRow>(`DELETE FROM ${relation} WHERE id = $1 ${returning}`, [row.id]);
    if (action === "edit") {
      return tx.query<KnowledgeRow>(
        `UPDATE ${relation} SET ${names.map((name, index) => `${name} = ${bindings[index]}`).join(", ")}
         WHERE id = $${names.length + 1} ${returning}`, [...args, row.id],
      );
    }
    return tx.query<KnowledgeRow>(
      `INSERT INTO ${relation} (source_index, ${names.join(", ")})
       VALUES ((SELECT coalesce(max(source_index), 0) + 1 FROM ${relation}), ${bindings.join(", ")}) ${returning}`, args,
    );
  });
  if (!result.rows[0]) throw new KnowledgeError("ไม่พบแถวนี้ กรุณาโหลดข้อมูลใหม่", 404);
  return result.rows[0];
}

async function inspectImport(db: Pick<KnowledgeDb, "query">, table: KnowledgeTable, file: string, incoming: KnowledgeRow[], newSource = false, workbookHash = "") {
  sourceName(file);
  if (!incoming.length) throw new KnowledgeError("ไฟล์ต้องมีข้อมูลอย่างน้อยหนึ่งแถว");
  const { rows: existing } = await db.query<KnowledgeRow>(
    `SELECT ${selectColumns(table)} FROM public.${table} WHERE source->>'file' = $1 ORDER BY ${table}.id`, [file],
  );
  if (newSource && existing.length) throw new KnowledgeError("ชื่อนี้มีข้อมูลอยู่แล้ว กรุณาใช้ไฟล์ Export ของชุดนั้น", 409);
  const oldIds = new Set(existing.map((row) => row.id));
  const seenIds = new Set<string>();
  const rows = incoming.map((row) => {
    const values = rowValues(table, row);
    if (!newSource && sourceOf(values.source) !== file) throw new KnowledgeError("ชื่อไฟล์ในข้อมูลไม่ตรงกับชุดที่จะนำเข้า");
    if (newSource || row.id == null) return { ...values, id: null };
    if (!bigintId(row.id) || !oldIds.has(row.id) || seenIds.has(row.id)) {
      throw new KnowledgeError("พบ ID ซ้ำ หรือ ID ที่ไม่อยู่ในชุดปัจจุบัน กรุณา Export ใหม่");
    }
    seenIds.add(row.id);
    return { ...values, id: row.id };
  });
  const token = createHash("sha256").update(JSON.stringify([table, file, newSource, workbookHash, existing, rows])).digest("hex");
  return {
    rows, token, before: existing.length, after: rows.length,
    add: rows.length - seenIds.size, edit: seenIds.size, remove: existing.length - seenIds.size,
  };
}

export async function previewImport(db: KnowledgeDb, table: KnowledgeTable, file: string, rows: KnowledgeRow[], newSource = false, workbookHash = "") {
  const { rows: _rows, ...preview } = await inspectImport(db, table, file, rows, newSource, workbookHash);
  return preview;
}

export async function importRows(db: KnowledgeDb, table: KnowledgeTable, file: string, rows: KnowledgeRow[], token: string, newSource = false, workbookHash = "") {
  return db.transaction(async (tx) => {
    const relation = `public.${table}`;
    await tx.query(`LOCK TABLE ${relation} IN SHARE ROW EXCLUSIVE MODE`);
    const { rows: incoming, token: current, ...result } = await inspectImport(tx, table, file, rows, newSource, workbookHash);
    if (token !== current) throw new KnowledgeError("ข้อมูลเปลี่ยนหลังตรวจสอบ กรุณาเปิดตัวอย่างอีกครั้ง", 409);
    const { required, optional } = KNOWLEDGE_TABLES[table];
    const fields = [...required, ...optional];
    const record = ["id bigint", ...fields.map((field) => `${field} ${field === "item_ids" ? "bigint[]" : "text"}`)].join(", ");
    const expression = (field: string) => field === "source"
      ? "jsonb_set(incoming.source::jsonb, '{file}', to_jsonb($2::text))"
      : `incoming.${field}`;
    const keepIds = incoming.flatMap((row) => row.id === null ? [] : [row.id]);
    const json = JSON.stringify(incoming);
    await tx.query(`DELETE FROM ${relation} WHERE source->>'file' = $1 AND NOT (id = ANY($2::bigint[]))`, [file, keepIds]);
    await tx.query(
      `UPDATE ${relation} target SET ${fields.map((field) => `${field} = ${expression(field)}`).join(", ")}
       FROM jsonb_to_recordset($1::jsonb) AS incoming(${record})
       WHERE target.id = incoming.id AND target.source->>'file' = $2`, [json, file],
    );
    await tx.query(
      `INSERT INTO ${relation} (source_index, ${fields.join(", ")})
       SELECT (SELECT coalesce(max(source_index), 0) FROM ${relation}) + row_number() OVER (), ${fields.map(expression).join(", ")}
       FROM jsonb_to_recordset($1::jsonb) AS incoming(${record}) WHERE id IS NULL`, [json, file],
    );
    return result;
  });
}
