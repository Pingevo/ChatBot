import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { PGlite } from "@electric-sql/pglite";
import { knowledgeColumns, knowledgeGridColumns, type KnowledgeRow } from "../src/lib/supabaseKnowledge";
import { handleKnowledgeRequest } from "../src/backend/service/supabaseKnowledgeHttp";
import { exportWorkbook, readWorkbook } from "../src/backend/service/supabaseKnowledgeWorkbook";
import { changeRow, importRows, listRows, previewImport, type KnowledgeDb } from "../src/backend/service/supabaseKnowledge";


const lookupSchema = `
  CREATE TABLE platforms (p_id int PRIMARY KEY, code text, name text);
  CREATE TABLE shopnames (s_id int PRIMARY KEY, p_id int, shop_id bigint, shop_name text, code_81 text, status text, synced_at timestamptz);
  CREATE TABLE shop_files (f_id int PRIMARY KEY, file_name text, s_id int, shop_id bigint, created_at timestamptz);
  INSERT INTO platforms VALUES (1, 'shopee', 'Shopee'), (2, 'lazada', 'Lazada');
  INSERT INTO shopnames (s_id,p_id,shop_id,shop_name) VALUES (1,1,101,'ร้านตัวอย่าง'), (2,2,202,'ร้านอีกแห่ง');
  INSERT INTO shop_files (f_id,file_name,s_id,shop_id) VALUES (1,'faq.xlsx',1,101), (2,'faq.xlsx',1,101),
    (3,'ambiguous.xlsx',1,101), (4,'ambiguous.xlsx',2,202);
`;

const product = {
  id: "9223372036854775806", source_index: 8, name: "=ข้อความไทย",
  description: "ข้อความ\r\nไทย\r".repeat(7000), source: '{"file":"สินค้า.xlsx","row":2}',
  category: "", item_ids: ["9223372036854775807", "9007199254740995", "-9223372036854775808", "0", null], brand: null, brand_source: "แค็ตตาล็อก\rฉบับทดสอบ\u000b\u007f\uffff",
};

test("Excel round-trips all columns without treating text as a formula", async () => {
  const buffer = await exportWorkbook("bot_products", [product], "สินค้า.xlsx");
  const workbook = await readWorkbook("bot_products", buffer);
  assert.equal(workbook.sourceFile, "สินค้า.xlsx");
  assert.deepEqual(workbook.rows, [product]);
  await assert.rejects(readWorkbook("bot_faqs", buffer));
});

test("search and replace are scoped to the exact source and roll back atomically", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(lookupSchema);
    await pg.exec(`CREATE TABLE bot_faqs (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      source_index integer NOT NULL UNIQUE,
      model_name text NOT NULL, question text NOT NULL CHECK (question <> 'reject'),
      answer text NOT NULL, source jsonb NOT NULL CHECK (jsonb_typeof(source) = 'object')
    )`);
    const db: KnowledgeDb = {
      query: (sql, args) => pg.query(sql, args),
      transaction: (run) => pg.transaction((tx) => run({ query: (sql, args) => tx.query(sql, args) })),
    };
    const create = (file: string, question: string) => ({
      model_name: "รุ่น A", question, answer: "ตอบ", source: JSON.stringify({ file }),
    });
    const keep = await changeRow(db, "bot_faqs", "add", create("a.xlsx", "100%"));
    await changeRow(db, "bot_faqs", "add", create("a.xlsx", "remove"));
    const other = await changeRow(db, "bot_faqs", "add", create("A.xlsx", "100X"));
    assert.deepEqual((await listRows(db, "bot_faqs", { search: "%", file: "", page: 1 })).rows.map((row) => row.id), [keep.id]);
    assert.equal((await listRows(db, "bot_faqs", { search: "", file: "", page: 1 })).total, 3);
    await assert.rejects(previewImport(db, "bot_faqs", "a.xlsx", [other]));
    const rows = [{ ...keep, answer: "อัปเดต" }, create("a.xlsx", "new")];
    const before = await previewImport(db, "bot_faqs", "a.xlsx", rows);
    assert.deepEqual([before.add, before.edit, before.remove], [1, 1, 1]);
    await changeRow(db, "bot_faqs", "edit", { ...keep, answer: "changed after preview" });
    await assert.rejects(importRows(db, "bot_faqs", "a.xlsx", rows, before.token));
    const invalid = [rows[0], create("a.xlsx", "reject")];
    const failed = await previewImport(db, "bot_faqs", "a.xlsx", invalid);
    await assert.rejects(importRows(db, "bot_faqs", "a.xlsx", invalid, failed.token));
    const unchanged = await listRows(db, "bot_faqs", { search: "", file: "a.xlsx", page: 1 });
    assert.equal(unchanged.total, 2);
    assert.equal(unchanged.rows[0].answer, "changed after preview");
    const confirmed = await previewImport(db, "bot_faqs", "a.xlsx", rows);
    await importRows(db, "bot_faqs", "a.xlsx", rows, confirmed.token);
    const after = await listRows(db, "bot_faqs", { search: "", file: "a.xlsx", page: 1 });
    assert.deepEqual(after.rows.map((row) => row.question), ["100%", "new"]);
    assert.equal(after.rows[0].id, keep.id);
    assert.equal((await listRows(db, "bot_faqs", { search: "", file: "A.xlsx", page: 1 })).rows[0].id, other.id);
    await changeRow(db, "bot_faqs", "delete", other);
    assert.equal((await listRows(db, "bot_faqs", { search: "", file: "A.xlsx", page: 1 })).total, 0);
  } finally {
    await pg.close();
  }
});

test("page sizes, lazy values and cell-only edits use the same guarded API", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(lookupSchema);
    await pg.exec(`CREATE TABLE bot_faqs (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      source_index integer NOT NULL UNIQUE, model_name text NOT NULL,
      question text NOT NULL, answer text NOT NULL, source jsonb NOT NULL
    );
    INSERT INTO bot_faqs (source_index, model_name, question, answer, source)
    SELECT idx, 'รุ่น A', 'question ' || idx, CASE WHEN idx = 1 THEN repeat('ก', 10241) WHEN idx = 2 THEN repeat('ข', 10240) ELSE 'short' END,
      '{"file":"faq.xlsx"}'::jsonb FROM generate_series(1, 1100) idx;`);
    const db: KnowledgeDb = {
      query: (sql, args) => pg.query(sql, args),
      transaction: (run) => pg.transaction((tx) => run({ query: (sql, args) => tx.query(sql, args) })),
    };
    const api = async (query: string, body?: Record<string, unknown>) => {
      const res = await handleKnowledgeRequest(new Request("http://localhost/api/admin/supabase-knowledge?table=bot_faqs&" + query,
        body ? { method: "POST", body: JSON.stringify(body) } : undefined), db, async () => {});
      return res.json();
    };
    for (const size of [50, 100, 200, 500, 1000]) {
      const page = await api("pageSize=" + size + "&page=2");
      assert.equal(page.total, 1100);
      assert.equal(page.rows[0].id, String(size + 1));
      assert.equal(page.rows.length, Math.min(size, 1100 - size));
    }
    assert.equal((await api("pageSize=501")).rows.length, 50);
    const list = await api("pageSize=50");
    assert.deepEqual(list.rows[0].truncated_fields, ["answer"]);
    assert.equal(list.rows[0].answer, "ก".repeat(160));
    assert.equal(list.rows[1].answer, "ข".repeat(10240));
    assert.equal((await api("action=cell&id=1&column=answer")).value, "ก".repeat(10241));
    await assert.rejects(api("action=cell&id=1&column=unknown"));
    await assert.rejects(api("action=edit-cell", { id: "1", column: "source_index", value: 80 }));
    const saved = await api("action=edit-cell", { id: "1", column: "answer", value: "แก้เฉพาะคำตอบ" });
    assert.equal(saved.value, "แก้เฉพาะคำตอบ");
    assert.equal((await api("action=cell&id=1&column=question")).value, "question 1");
    assert.deepEqual(knowledgeGridColumns("bot_products"),
      ["id", "source_index", "name", "brand", "category", "description", "shop_name", "platform_name", "item_ids", "source", "brand_source"]);
    assert.deepEqual(knowledgeColumns("bot_products"),
      ["id", "source_index", "name", "description", "source", "category", "item_ids", "brand", "brand_source"]);
  } finally {
    await pg.close();
  }
});

test("public catalog is read-only outside knowledge, joins preserve row identity, and actions are audited", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(lookupSchema);
    await pg.exec(`CREATE TABLE bot_faqs (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, source_index integer NOT NULL UNIQUE,
      model_name text NOT NULL, question text NOT NULL, answer text NOT NULL, source jsonb NOT NULL
    );
    INSERT INTO bot_faqs (source_index,model_name,question,answer,source) VALUES
    (1,'A','ถามหนึ่ง','ตอบหนึ่ง','{"file":"faq.xlsx"}'),
    (2,'B','ถามสอง','ตอบสอง','{"file":"ambiguous.xlsx"}'),
    (3,'C','ถามสาม','ตอบสาม','{"file":"missing.xlsx"}');`);
    const db: KnowledgeDb = {
      query: (sql, args) => pg.query(sql, args),
      transaction: (run) => pg.transaction((tx) => run({ query: (sql, args) => tx.query(sql, args) })),
    };
    const events: Record<string, unknown>[] = [];
    const api = (query: string, init?: RequestInit) => handleKnowledgeRequest(
      new Request("http://localhost/api/admin/supabase-knowledge?" + query, init), db, async (detail) => { events.push(detail); },
    );
    const list = await (await api("table=bot_faqs")).json();
    assert.equal(list.total, 3);
    assert.deepEqual(list.rows.map((row: KnowledgeRow) => [row.id, row.shop_name, row.platform_name]),
      [["1","ร้านตัวอย่าง","Shopee"], ["2",null,null], ["3",null,null]]);
    assert.equal((await (await api("table=bot_faqs&q=Shopee")).json()).total, 1);
    await pg.exec(`CREATE TABLE bot_products (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, source_index integer NOT NULL UNIQUE,
      name text, description text, source jsonb, category text, item_ids bigint[], brand text, brand_source text
    );
    INSERT INTO bot_products (source_index,name,description,source,brand) VALUES
      (1,'Adapter','charger','{"file":"faq.xlsx"}','CUKTECH'),
      (2,'Cuktech case','spare case','{"file":"faq.xlsx"}','Other'),
      (3,'Power bank','charger','{"file":"missing.xlsx"}','Cuktech %_'),
      (4,'Black Shark Pad','tablet','{"file":"faq.xlsx"}','Black Shark');`);
    for (const term of ["cuktech", "CUKTECH", "CukTech"]) {
      const result = await (await api("table=bot_products&field=brand&q=" + term)).json();
      assert.deepEqual(result.rows.map((row: KnowledgeRow) => row.id), ["1", "3"]);
    }
    assert.equal((await (await api("table=bot_products&q=cuktech")).json()).total, 3);
    await pg.exec(`UPDATE bot_products SET
      source=source || '{"row":97,"cell":"B247","raw_row_index":494}'::jsonb,
      brand_source='CatalogReference' WHERE id=4;
      INSERT INTO bot_products (id,source_index,name,description,source,brand)
      OVERRIDING SYSTEM VALUE
      SELECT idx,idx,'Sort fixture','Pagination fixture','{"file":"sort.xlsx"}',NULL FROM generate_series(10,70) idx;`);
    const ids = async (params: string) => (await (await api(params)).json()).rows.map((row: KnowledgeRow) => row.id);
    assert.deepEqual(await ids("table=bot_products&q=b247"), ["4"]);
    assert.deepEqual(await ids("table=bot_products&q=catalogreference"), ["4"]);
    assert.deepEqual((await ids("table=bot_products&sort=id&direction=asc")).slice(0, 6), ["1","2","3","4","10","11"]);
    assert.deepEqual((await ids("table=bot_products&sort=id&direction=desc&q=Pagination&page=2")).slice(0, 3), ["20","19","18"]);
    assert.deepEqual(await ids("table=bot_products&sort=brand&direction=asc&q=CatalogReference"), ["4"]);
    const orderedPlatforms = await (await api("table=platforms&sort=name&direction=desc")).json();
    assert.deepEqual(orderedPlatforms.rows.map((row: KnowledgeRow) => row.name), ["Shopee","Lazada"]);
    await assert.rejects(api("table=platforms&sort=brand&direction=asc"), { status: 400 });
    await assert.rejects(api("table=platforms&sort=name&direction=invalid"), { status: 400 });
    const sortedShops = await (await api("table=shopnames&sort=shop_id&direction=desc")).json();
    assert.deepEqual(sortedShops.rows.map((row: KnowledgeRow) => row.shop_id), ["202","101"]);

    assert.equal((await (await api("table=bot_products&field=brand&q=cuktech&file=faq.xlsx")).json()).total, 1);
    assert.equal((await (await api("table=bot_products&field=brand&q=%25_")).json()).total, 1);
    assert.equal((await (await api("table=bot_products&field=brand&q=BlackShark")).json()).total, 1);
    assert.equal((await (await api("table=bot_products&field=brand&q=cukteck")).json()).total, 2);
    assert.equal((await (await api("table=bot_products&field=brand&q=cu kTeCH")).json()).total, 2);
    assert.equal((await (await api("table=bot_products&field=brand&q=cuketch")).json()).total, 2);
    await pg.exec(`UPDATE bot_faqs SET question='Wi-Fi มีปัญหา' WHERE id=1;
      UPDATE bot_faqs SET answer='GPS จับสัญญาณไม่ได้' WHERE id=2;
      UPDATE bot_faqs SET question='GPS ติด ๆ ดับ ๆ' WHERE id=3;`);
    for (const term of ["GPS มีปัญหา", "GPSมีปัญหา"]) {
      const ranked = await (await api("table=bot_faqs&mode=related&q=" + encodeURIComponent(term))).json();
      assert.deepEqual(ranked.rows.map((row: KnowledgeRow) => row.id), ["3", "2"]);
    }
    await pg.exec(`UPDATE bot_faqs SET question='ถามหนึ่ง' WHERE id=1;`);

    assert.equal((await (await api("table=bot_faqs&field=platform_name&q=sHoPeE")).json()).total, 1);
    assert.equal((await (await api("table=platforms&field=code&q=SHOPEE")).json()).total, 1);
    await assert.rejects(api("table=bot_faqs&field=brand&q=cuktech"), { status: 400 });
    const catalog = await (await api("table=shopnames&q=ร้านตัวอย่าง")).json();
    assert.equal(catalog.total, 1);
    assert.equal(catalog.rows[0].shop_id, "101");
    for (const action of ["add", "edit", "edit-cell", "delete", "inspect", "preview", "apply"]) {
      await assert.rejects(api("table=shopnames&action=" + action, { method: "POST" }), { status: 403 });
    }
    await assert.rejects(api("table=bot_private.llm_keys"), { status: 404 });
    await assert.rejects(api("table=bot_faqs&action=edit-cell", { method: "POST", body: JSON.stringify({
      id: "1", column: "shop_name", value: "ห้ามแก้",
    }) }));
    const sharedExport = await api("table=platforms&action=export");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(await sharedExport.arrayBuffer());
    assert.equal(book.getWorksheet("platforms")?.getCell("C2").text, "Shopee");
    const faqExport = await api("table=bot_faqs&action=export&file=faq.xlsx");
    const bytes = await faqExport.arrayBuffer();
    assert.equal((await readWorkbook("bot_faqs", Buffer.from(bytes))).rows[0].question, "ถามหนึ่ง");
    const body = (token?: string) => {
      const form = new FormData();
      form.set("workbook", new File([bytes], "faq.xlsx"));
      form.set("source","faq.xlsx"); form.set("target","faq.xlsx");
      if(token) form.set("token",token);
      return form;
    };
    const preview = await (await api("table=bot_faqs&action=preview", { method:"POST", body:body() })).json();
    await api("table=bot_faqs&action=apply", { method:"POST", body:body(preview.token) });
    await api("table=bot_faqs&action=edit-cell", {method:"POST",body:JSON.stringify({id:"1",column:"answer",value:"ใหม่"})});
    await api("table=bot_faqs&action=delete", {method:"POST",body:JSON.stringify({id:"2"})});
    await api("table=bot_faqs&action=add", {method:"POST",body:JSON.stringify({model_name:"D",question:"q",answer:"a",source:'{"file":"faq.xlsx"}'})});
    assert.deepEqual(events.map(({ table, action })=>[table,action]), [
      ["platforms","export"], ["bot_faqs","export"], ["bot_faqs","import"],
      ["bot_faqs","edit-cell"], ["bot_faqs","delete"], ["bot_faqs","add"],
    ]);
    assert.equal(events[0].row_count, 2);
    assert.equal(events[1].file, "faq.xlsx");

    const legacy = await pg.query<{id:string}>(`INSERT INTO bot_faqs (source_index,model_name,question,answer,source)
      VALUES (100,'Legacy','q','a','{}') RETURNING id::text`);
    const id = legacy.rows[0].id;
    await api("table=bot_faqs&action=edit-cell", { method:"POST", body:JSON.stringify({ id,column:"answer",value:"ใหม่" }) });
    await api("table=bot_faqs&action=delete", { method:"POST", body:JSON.stringify({ id }) });
    assert.deepEqual(events.slice(-2).map(({action,file})=>[action,file]), [["edit-cell",null],["delete",null]]);
  } finally {
    await pg.close();
  }
});
