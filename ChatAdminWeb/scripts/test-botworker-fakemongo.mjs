// test-botworker-fakemongo.mjs — shared Fake Mongo surface สำหรับ botworker test harnesses
// ✅ ห้าม redirect service ใดๆ ผ่านไฟล์นี้ — นี่คือ in-memory Mongo เท่านั้น
// Semantics ที่ต้องตรง Mongo จริง:
//   - findOneAndUpdate default คืน BEFORE; returnDocument:"after" เท่านั้นที่คืน post-update
//   - find/findOne/toArray คืน structuredClone (driver จริงคืน deserialized copy)
//   - filter null → match field ที่ missing หรือ null (Mongo semantics)
//   - _id uniqueness → E11000; upsert seed equality fields จาก filter
//   - $push/$addToSet($each), $nin, $size, $type:"date", multi-key sort, limit/skip/project

export const COLLECTIONS = {
  conversations: "conversations",
  messages: "messages",
  shops: "shops", // ⚡ Phase 2D — botworker scope resolver reads shops coll
  shopPersonas: "shop_personas",
  bufferMessages: "buffer_messages",
  chatProcessing: "chat_processing",
  shadowReplies: "shadow_replies",
  botworkerEvents: "botworker_events",
  botsSettings: "bots_settings",
  workflows: "workflows",
  workflowRuns: "workflow_runs",
  workflowMessages: "workflow_messages",
  workflowReplies: "workflow_replies",
  admins: "admins",
  sessions: "sessions",
  shopTeamAssignments: "shop_team_assignments",
  platformTeamAssignments: "platform_team_assignments",
  assignmentCursors: "assignment_cursors",
  assignmentConfigs: "assignment_configs",
  assignmentAudits: "assignment_audits",
  adminLogs: "admin_logs",
    shopeeOutboundOperations: "shopee_outbound_operations",
  triggers: "triggers",
  testStatusConversation: "test_status_conversation",
  testChatSessions: "test_chat_sessions",
  botworkerMessages: "botworker_messages",
  systemConfigs: "system_configs",
  statusConversations: "status_conversations",
  customers: "customers",
  closeHistory: "close_history",
};

const OID_CHARS = "0123456789abcdef";

/**
 * @param {object} state — caller-owned mutable state; fields consulted lazily:
 *   findHook/findOneHook/insertOneHook/updateOneHook/findOneAndUpdateHook?: (coll, filter, update?) => any — race/error-injection seams
 *   uniqueKeys?: Record<string,string[]>,
 *   onInsert?: (name, doc) => void — side counter hooks
 *   onQuery?: (coll, op, filter) => void — query counter (find/findOne/count/insert/update/delete/distinct)
 *   queryDelayMs?: number — artificial read latency (find/toArray/findOne) สำหรับ perf tests
 */
export function createFakeMongo(state = {}) {
  const store = new Map();
  let oidCounter = 0;
  const hook = (k) => state[k];

  function fakeColl(name) {
    if (!store.has(name)) store.set(name, []);
    return store.get(name);
  }

  function genOid() {
    oidCounter++;
    return oidCounter.toString(16).padStart(24, "0").split("").map((c, i) => OID_CHARS[(parseInt(c, 16) + i) % 16]).join("");
  }

  function enforceUnique(name, doc, excludeDoc) {
    // _id unique เสมอ — Mongo จริง enforce เอง
    if (doc._id != null && fakeColl(name).some((d) => d !== excludeDoc && d._id === doc._id)) {
      const err = new Error(`E11000 duplicate key error collection: ${name} index: _id_ dup key: { _id: "${doc._id}" }`);
      err.code = 11000;
      throw err;
    }
    const keys = state.uniqueKeys?.[name] || [];
    for (const key of keys) {
      // key เดียว = field เดียว; "a+b" = compound unique (เช่น production
      // (workflow_id, version_seq)) — ทุก field ต้องตรงพร้อมกันจึง clash
      const fields = key.split("+");
      const v = fields.map((f) => val(doc, f));
      if (v.some((x) => x === undefined || x === null)) continue;
      const clash = fakeColl(name).find((d) => d !== excludeDoc && fields.every((f, i) => val(d, f) === v[i]));
      if (clash) {
        const err = new Error(`E11000 duplicate key error collection: ${name} index: ${key}_1 dup key: { ${key}: ${JSON.stringify(fields.length === 1 ? v[0] : v)} }`);
        err.code = 11000;
        throw err;
      }
    }
  }

  function val(doc, key) {
    const parts = key.split(".");
    let v = doc;
    for (const p of parts) {
      if (v == null) return undefined;
      v = v[p];
    }
    return v;
  }

  function matchCond(v, cond) {
    if (cond instanceof RegExp) return typeof v === "string" && cond.test(v);
    // Mongo: ค่า null ใน filter match ทั้ง missing field และ null
    if (cond === null) return v == null;
    // Mongo compares ObjectId by value — intercept ก่อน operator-object branch
    if (cond && typeof cond === "object" && typeof cond.equals === "function") {
      return !!(v && typeof v.equals === "function" && v.equals(cond));
    }
    if (cond !== null && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      for (const [op, operand] of Object.entries(cond)) {
        if (op === "$ne") { if (v === operand || (operand == null && v == null)) return false; continue; }
        if (op === "$gte") { if (!(v >= operand)) return false; continue; }
        if (op === "$gt") { if (!(v > operand)) return false; continue; }
        if (op === "$lte") { if (!(v <= operand)) return false; continue; }
        if (op === "$lt") { if (!(v < operand)) return false; continue; }
        if (op === "$exists") { if ((v !== undefined) !== operand) return false; continue; }
        if (op === "$regex") { if (!(typeof v === "string" && new RegExp(operand, cond.$options || "").test(v))) return false; continue; }
        if (op === "$options") continue;
        if (op === "$in") { if (!Array.isArray(operand) || !operand.includes(v)) return false; continue; }
        if (op === "$nin") { if (Array.isArray(operand) && operand.includes(v)) return false; continue; }
        if (op === "$size") { if (!Array.isArray(v) || v.length !== operand) return false; continue; }
        if (op === "$type") { if (operand === "date" ? !(v instanceof Date) : typeof v !== operand) return false; continue; }
        return false;
      }
      return true;
    }
    if (Array.isArray(v)) return v.includes(cond);
    // Mongo compares Date by value, not identity
    if (v instanceof Date && cond instanceof Date) return v.getTime() === cond.getTime();
    return v === cond;
  }

  function matches(doc, filter, vars = {}) {
    for (const [k, cond] of Object.entries(filter)) {
      if (k === "$and") { if (!cond.every((c) => matches(doc, c, vars))) return false; continue; }
      if (k === "$or") { if (!cond.some((c) => matches(doc, c, vars))) return false; continue; }
      if (k === "$nor") { if (cond.some((c) => matches(doc, c, vars))) return false; continue; }
      if (k === "$expr") { if (!evalExpr(cond, doc, vars)) return false; continue; }
      if (!matchCond(val(doc, k), cond)) return false;
    }
    return true;
  }

  function setPath(doc, key, v) {
    const parts = key.split(".");
    let t = doc;
    for (let i = 0; i < parts.length - 1; i++) { t = t[parts[i]] ??= {}; }
    t[parts[parts.length - 1]] = v;
  }
  function unsetPath(doc, key) {
    const parts = key.split(".");
    let t = doc;
    for (let i = 0; i < parts.length - 1; i++) { t = t?.[parts[i]]; }
    if (t) delete t[parts[parts.length - 1]];
  }

  function applyUpdate(doc, update, isInsert) {
    for (const [op, fields] of Object.entries(update)) {
      if (op === "$set") for (const [k, v] of Object.entries(fields)) setPath(doc, k, v);
      else if (op === "$setOnInsert") { if (isInsert) for (const [k, v] of Object.entries(fields)) setPath(doc, k, v); }
      else if (op === "$unset") for (const k of Object.keys(fields)) unsetPath(doc, k);
      else if (op === "$inc") for (const [k, v] of Object.entries(fields)) setPath(doc, k, (val(doc, k) ?? 0) + v);
      else if (op === "$push") for (const [k, v] of Object.entries(fields)) {
        const arr = val(doc, k) ?? [];
        if (!Array.isArray(arr)) continue;
        if (v && typeof v === "object" && Array.isArray(v.$each)) arr.push(...v.$each); else arr.push(v);
        setPath(doc, k, arr);
      }
      else if (op === "$addToSet") for (const [k, v] of Object.entries(fields)) {
        const arr = val(doc, k) ?? [];
        if (!Array.isArray(arr)) continue;
        const items = v && typeof v === "object" && Array.isArray(v.$each) ? v.$each : [v];
        for (const it of items) if (!arr.includes(it)) arr.push(it);
        setPath(doc, k, arr);
      }
      else if (op === "$pull") for (const [k, v] of Object.entries(fields)) {
        const arr = val(doc, k) ?? [];
        if (!Array.isArray(arr)) continue;
        const drop = v && typeof v === "object" && Array.isArray(v.$in) ? new Set(v.$in) : null;
        setPath(doc, k, arr.filter((it) => (drop ? !drop.has(it) : it !== v)));
      }
      else throw new Error("fake mongo: unsupported update op " + op);
    }
  }

  // aggregation expression eval — scope: field refs + ops used by routes
  function evalExpr(expr, doc, vars = {}) {
    if (typeof expr === "string" && expr.startsWith("$$")) return val(vars, expr.slice(2));
    if (typeof expr === "string" && expr.startsWith("$")) return val(doc, expr.slice(1));
    if (expr && typeof expr === "object" && !Array.isArray(expr)) {
      if (expr instanceof Date) return expr;
      if (expr.$gte) { const [a, b] = expr.$gte.map((e) => evalExpr(e, doc, vars)); return a >= b; }
      if (expr.$floor !== undefined) return Math.floor(evalExpr(expr.$floor, doc, vars));
      if (expr.$divide) { const [a, b] = expr.$divide.map((e) => evalExpr(e, doc, vars)); return a / b; }
      if (expr.$reduce) {
        const { input, initialValue, in: body } = expr.$reduce;
        return evalExpr(input, doc, vars).reduce((value, item) => evalExpr(body, doc, { ...vars, value, this: item }), evalExpr(initialValue, doc, vars));
      }
      if (expr.$setUnion) {
        const items = expr.$setUnion.flatMap((part) => evalExpr(part, doc, vars));
        return [...new Map(items.map((item) => [JSON.stringify(item), item])).values()];
      }
      if (expr.$setDifference) {
        const [items, excluded] = expr.$setDifference.map((part) => evalExpr(part, doc, vars));
        const keys = new Set(excluded.map((item) => JSON.stringify(item)));
        return items.filter((item) => !keys.has(JSON.stringify(item)));
      }
      for (const [op, component] of [["$year", "year"], ["$month", "month"], ["$dayOfMonth", "day"], ["$hour", "hour"], ["$dayOfWeek", "weekday"]]) {
        if (!(op in expr)) continue;
        const spec = expr[op];
        const date = evalExpr(spec.date ?? spec, doc, vars);
        if (!(date instanceof Date)) return null;
        const format = new Intl.DateTimeFormat("en-US", {
          timeZone: spec.timezone || "UTC",
          ...(component === "hour" ? { hour: "numeric", hourCycle: "h23" } : { [component]: component === "weekday" ? "short" : "numeric" }),
        });
        const part = format.formatToParts(date).find((p) => p.type === component)?.value;
        return component === "weekday" ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part) + 1 : Number(part);
      }
      if (expr.$ifNull) {
        for (const e of expr.$ifNull) { const v = evalExpr(e, doc, vars); if (v != null) return v; }
        return null;
      }
      if (expr.$dateToString) {
        const date = evalExpr(expr.$dateToString.date, doc, vars);
        if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
        const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
          timeZone: expr.$dateToString.timezone || "UTC", year: "numeric", month: "2-digit", day: "2-digit",
        }).formatToParts(date).map((part) => [part.type, part.value]));
        return String(expr.$dateToString.format || "%Y-%m-%d")
          .replace("%Y", parts.year).replace("%m", parts.month).replace("%d", parts.day);
      }
      if (expr.$eq) { const [a, b] = expr.$eq.map((e) => evalExpr(e, doc, vars)); return a === b; }
      if (expr.$ne) { const [a, b] = expr.$ne.map((e) => evalExpr(e, doc, vars)); return a !== b; }
      if (expr.$gt) { const [a, b] = expr.$gt.map((e) => evalExpr(e, doc, vars)); return a > b; }
      if (expr.$in) { const [a, arr] = [evalExpr(expr.$in[0], doc, vars), evalExpr(expr.$in[1], doc, vars)]; return Array.isArray(arr) && arr.includes(a); }
      if (expr.$and) return expr.$and.every((e) => evalExpr(e, doc, vars));
      if (expr.$max) return expr.$max.map((e) => evalExpr(e, doc, vars)).reduce((max, v) => max === undefined || v > max ? v : max, undefined);
      if (expr.$arrayElemAt) {
        const [array, index] = expr.$arrayElemAt.map((e) => evalExpr(e, doc, vars));
        return Array.isArray(array) ? array[index] : undefined;
      }
      if (expr.$cond) { const [c, t, f] = expr.$cond; return evalExpr(c, doc, vars) ? evalExpr(t, doc, vars) : evalExpr(f, doc, vars); }
      if (!Object.keys(expr).some((key) => key.startsWith("$"))) return Object.fromEntries(Object.entries(expr).map(([key, value]) => [key, evalExpr(value, doc, vars)]));
    }
    return expr;
  }

  function groupDocs(docs, spec) {
    const groups = new Map();
    const isPlainIdObj = (e) =>
      e && typeof e === "object" && !Array.isArray(e) && !(e instanceof Date) &&
      !Object.keys(e).some((k) => k.startsWith("$"));
    for (const d of docs) {
      // composite _id object → evaluate each sub-expression (e.g. {s:"$status", o:"$assigned_to"})
      const id = isPlainIdObj(spec._id)
        ? Object.fromEntries(Object.entries(spec._id).map(([k, v]) => [k, evalExpr(v, d)]))
        : evalExpr(spec._id, d) ?? null;
      const key = JSON.stringify(id);
      if (!groups.has(key)) groups.set(key, { _id: id, __docs: [] });
      groups.get(key).__docs.push(d);
    }
    return [...groups.values()].map((g) => {
      const out = { _id: g._id };
      for (const [k, acc] of Object.entries(spec)) {
        if (k === "_id") continue;
        if (acc && acc.$sum !== undefined) {
          out[k] = g.__docs.reduce((n, d) => n + (Number(evalExpr(acc.$sum, d)) || 0), 0);
        } else if (acc && acc.$max !== undefined) {
          out[k] = g.__docs.reduce((m, d) => { const v = evalExpr(acc.$max, d); return m === undefined || v > m ? v : m; }, undefined);
        } else if (acc && acc.$min !== undefined) {
          out[k] = g.__docs.reduce((m, d) => { const v = evalExpr(acc.$min, d); return m === undefined || v < m ? v : m; }, undefined);
        } else if (acc && acc.$addToSet !== undefined) {
          const values = g.__docs.map((d) => evalExpr(acc.$addToSet, d));
          out[k] = [...new Map(values.map((v) => [JSON.stringify(v), v])).values()];
        } else if (acc && acc.$push !== undefined) {
          out[k] = g.__docs.map((d) => evalExpr(acc.$push, d));
        } else if (acc && acc.$first !== undefined) {
          out[k] = evalExpr(acc.$first, g.__docs[0]);
        } else if (acc && acc.$last !== undefined) {
          out[k] = evalExpr(acc.$last, g.__docs[g.__docs.length - 1]);
        } else {
          throw new Error("fake mongo: unsupported group accumulator " + JSON.stringify(acc));
        }
      }
      return out;
    });
  }

  // multi-key sort — shared by find() cursor และ aggregate $sort stage
  function sortDocs(docs, spec) {
    const entries = Array.isArray(spec) ? spec : Object.entries(spec || {});
    return [...docs].sort((a, b) => {
      for (const [k, dir] of entries) {
        const av = val(a, k) ?? 0, bv = val(b, k) ?? 0;
        if (av < bv) return dir === -1 ? 1 : -1;
        if (av > bv) return dir === -1 ? -1 : 1;
      }
      return 0;
    });
  }

  function applyProject(docs, spec) {
    const entries = Object.entries(spec || {});
    if (!entries.length) return docs;
    const include = entries.some(([, v]) => v);
    return docs.map((d) => {
      if (!include) { const c = structuredClone(d); for (const [k] of entries) unsetPath(c, k); return c; }
      const out = { _id: d._id };
      for (const [k, v] of entries) {
        if (v === 0 || v === false) continue;
        if (v === 1 || v === true) {
          if (val(d, k) !== undefined) setPath(out, k, val(d, k));
        } else {
          setPath(out, k, evalExpr(v, d));
        }
      }
      return out;
    });
  }

  class FakeCollection {
    constructor(name) { this.name = name; }
    get docs() { return fakeColl(this.name); }

    async findOne(filter = {}) {
      const h = hook("findOneHook");
      if (h) await h(this.name, filter);
      await state.onQuery?.(this.name, "findOne", filter);
      if (state.queryDelayMs) await new Promise((r) => setTimeout(r, state.queryDelayMs));
      const d = this.docs.find((d) => matches(d, filter));
      return d ? structuredClone(d) : null;
    }
    find(filter = {}, opts = {}) {
      const self = this;
      let sorted = null, skipped = 0, limited = null, proj = opts.projection || null;
      const cursor = {
        sort(spec) { sorted = Object.entries(spec || {}); return cursor; },
        skip(n) { skipped = n; return cursor; },
        limit(n) { limited = n; return cursor; },
        project(spec) { proj = spec; return cursor; },
        async toArray() {
          await state.onQuery?.(self.name, "find", filter);
          const h = hook("findHook");
          if (h) await h(self.name, filter);
          if (state.queryDelayMs) await new Promise((r) => setTimeout(r, state.queryDelayMs));
          let docs = self.docs.filter((d) => matches(d, filter));
          if (sorted) docs = sortDocs(docs, sorted);
          if (skipped) docs = docs.slice(skipped);
          if (limited != null) docs = docs.slice(0, limited);
          if (proj) docs = applyProject(docs, proj);
          return docs.map((d) => structuredClone(d));
        },
      };
      return cursor;
    }
    async insertOne(doc) {
      const h = hook("insertOneHook");
      if (h) await h(this.name, doc);
      await state.onQuery?.(this.name, "insertOne", doc);
      enforceUnique(this.name, doc);
      if (doc._id === undefined) doc._id = genOid();
      this.docs.push(doc);
      if (state.onInsert) state.onInsert(this.name, doc);
      return { acknowledged: true, insertedId: doc._id };
    }
    async insertMany(docs) {
      const ids = [];
      for (const d of docs) ids.push((await this.insertOne(d)).insertedId);
      return { acknowledged: true, insertedIds: ids, insertedCount: ids.length };
    }
    async updateOne(filter, update, opts = {}) {
      const h = hook("updateOneHook");
      if (h) await h(this.name, filter, update);
      await state.onQuery?.(this.name, "updateOne", filter);
      const d = this.docs.find((d) => matches(d, filter));
      if (d) {
        applyUpdate(d, update, false);
        enforceUnique(this.name, d, d);
        return { acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }
      if (opts.upsert) {
        const doc = {};
        for (const [k, v] of Object.entries(filter)) {
          if (k.startsWith("$")) continue;
          if (v !== null && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) continue;
          setPath(doc, k, v);
        }
        applyUpdate(doc, update, true);
        await this.insertOne(doc);
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: doc._id };
      }
      return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    }
    async updateMany(filter, update, opts = {}) {
      await state.onQuery?.(this.name, "updateMany", filter);
      const h = hook("updateManyHook");
      if (h && (await h(this.name, filter, update)) === "skip") {
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0 }; // veto — simulate CAS miss
      }
      let n = 0;
      for (const d of this.docs.filter((d) => matches(d, filter))) { applyUpdate(d, update, false); n++; }
      if (n === 0 && opts.upsert) return this.updateOne(filter, update, opts);
      return { acknowledged: true, matchedCount: n, modifiedCount: n };
    }
    // Mongo จริง: default คืน doc ก่อน update; returnDocument:"after" เท่านั้นที่คืนหลัง update
    async findOneAndUpdate(filter, update, opts = {}) {
      const h = hook("findOneAndUpdateHook");
      if (h) await h(this.name, filter);
      await state.onQuery?.(this.name, "findOneAndUpdate", filter);
      const d = this.docs.find((d) => matches(d, filter));
      if (!d) {
        if (opts.upsert) {
          const doc = {};
          for (const [k, v] of Object.entries(filter)) {
            if (k.startsWith("$")) continue;
            if (v !== null && typeof v === "object" && !(v instanceof Date) && !Array.isArray(v)) continue;
            setPath(doc, k, v);
          }
          applyUpdate(doc, update, true);
          await this.insertOne(doc);
          return opts.returnDocument === "after" ? structuredClone(doc) : null;
        }
        return null;
      }
      const before = structuredClone(d);
      applyUpdate(d, update, false);
      enforceUnique(this.name, d, d);
      return opts.returnDocument === "after" ? structuredClone(d) : before;
    }
    async deleteMany(filter = {}) {
      await state.onQuery?.(this.name, "deleteMany", filter);
      const docs = this.docs;
      const before = docs.length;
      for (let i = docs.length - 1; i >= 0; i--) if (matches(docs[i], filter)) docs.splice(i, 1);
      return { acknowledged: true, deletedCount: before - docs.length };
    }
    async deleteOne(filter = {}) {
      await state.onQuery?.(this.name, "deleteOne", filter);
      const h = hook("deleteOneHook");
      if (h) await h(this.name, filter);
      const i = this.docs.findIndex((d) => matches(d, filter));
      if (i < 0) return { acknowledged: true, deletedCount: 0 };
      this.docs.splice(i, 1);
      return { acknowledged: true, deletedCount: 1 };
    }
    async distinct(field, filter = {}) {
      await state.onQuery?.(this.name, "distinct", filter);
      return [...new Set(this.docs.filter((d) => matches(d, filter)).map((d) => val(d, field)).filter((v) => v !== undefined))];
    }
    async countDocuments(filter = {}) {
      await state.onQuery?.(this.name, "countDocuments", filter);
      if (state.queryDelayMs) await new Promise((r) => setTimeout(r, state.queryDelayMs));
      return this.docs.filter((d) => matches(d, filter)).length;
    }
    async estimatedDocumentCount() { await state.onQuery?.(this.name, "estimatedDocumentCount", {}); return this.docs.length; }
    async indexes() { return []; }
    aggregate(pipeline = []) {
      const self = this;
      // onQuery ต้อง fire ตอน call (ไม่ใช่ตอน consume) — instrumentation contract:
      //   attempt นับแม้ cursor ไม่ถูก iterate (M-INT meta-test)
      const fire = state.onQuery?.(self.name, "aggregate", pipeline);
      return {
        async toArray() {
          await fire;
          let docs = self.docs.slice();
          for (const stage of pipeline) {
            if (stage.$match) docs = docs.filter((d) => matches(d, stage.$match));
            else if (stage.$group) docs = groupDocs(docs, stage.$group);
            else if (stage.$sort) docs = sortDocs(docs, stage.$sort);
            else if (stage.$limit !== undefined) docs = docs.slice(0, stage.$limit);
            else if (stage.$skip !== undefined) docs = docs.slice(stage.$skip);
            else if (stage.$project) docs = applyProject(docs, stage.$project);
            else if (stage.$set) docs = docs.map((d) => {
              const copy = structuredClone(d);
              for (const [key, expr] of Object.entries(stage.$set)) setPath(copy, key, evalExpr(expr, d));
              return copy;
            });
            else if (stage.$lookup) {
              const { from, localField, foreignField, as, let: letSpec, pipeline: lookupPipeline } = stage.$lookup;
              const foreign = fakeColl(from);
              docs = docs.map((d) => {
                let joined;
                if (Array.isArray(lookupPipeline)) {
                  const vars = Object.fromEntries(Object.entries(letSpec || {}).map(([key, expr]) => [key, evalExpr(expr, d)]));
                  joined = foreign.slice();
                  for (const inner of lookupPipeline) {
                    if (inner.$match) joined = joined.filter((f) => matches(f, inner.$match, vars));
                    else if (inner.$sort) joined = sortDocs(joined, inner.$sort);
                    else if (inner.$limit !== undefined) joined = joined.slice(0, inner.$limit);
                    else if (inner.$project) joined = applyProject(joined, inner.$project);
                    else if (inner.$count) joined = [{ [inner.$count]: joined.length }];
                    else if (inner.$set) joined = joined.map((f) => {
                      const copy = structuredClone(f);
                      for (const [key, expr] of Object.entries(inner.$set)) setPath(copy, key, evalExpr(expr, f, vars));
                      return copy;
                    });
                    else throw new Error(`fake mongo: lookup pipeline stage unsupported (${Object.keys(inner)})`);
                  }
                } else {
                  joined = foreign.filter((f) => val(f, foreignField) === val(d, localField));
                }
                return { ...d, [as]: joined };
              });
            }
            else if (stage.$unwind) {
              const path = typeof stage.$unwind === "string" ? stage.$unwind : stage.$unwind.path;
              const key = path.startsWith("$") ? path.slice(1) : path;
              const preserveEmpty = typeof stage.$unwind === "object" && stage.$unwind.preserveNullAndEmptyArrays === true;
              const out = [];
              for (const d of docs) {
                const arr = val(d, key);
                if (!Array.isArray(arr) || arr.length === 0) {
                  if (preserveEmpty) out.push(d);
                  continue;
                }
                for (const el of arr) { const c = { ...d }; setPath(c, key, el); out.push(c); }
              }
              docs = out;
            }
            else if (stage.$count) docs = [{ [stage.$count]: docs.length }];
            else throw new Error(`fake mongo: aggregate stage unsupported (${Object.keys(stage)})`);
          }
          return docs.map((d) => structuredClone(d));
        },
      };
    }
  }

  async function getCollection(name) { return new FakeCollection(name); }

  return { fakeColl, store, FakeCollection, getCollection, COLLECTIONS };
}

// ── shared leaf mocks (botCallService + systemConfigService) ──
// ใช้ร่วมกันทั้งสอง harness — state contract เดียวกัน:
//   state.calls.callBot/botInFlight · callBotHang/callBotDelayMs/callBotError · state.config
export function makeCallBotMock(state) {
  /** @param {{ signal?: AbortSignal }} [params] */
  return async function callBot(params = {}) {
    state.calls.callBot++;
    state.calls.botInFlight++;
    if (state.callBotParams) state.callBotParams.push(params);
    try {
      if (state.callBotHang) {
        // ค้างจน caller abort — พิสูจน์ bounded HTTP timeout (AbortSignal)
        await new Promise((_, rej) => {
          const t = setTimeout(() => rej(new Error("mock hang timeout — caller never aborted")), 400);
          params.signal?.addEventListener("abort", () => {
            clearTimeout(t);
            rej(Object.assign(new Error("bot call aborted"), { name: "AbortError" }));
          });
        });
      }
      if (state.callBotDelayMs > 0) {
        await new Promise((r) => setTimeout(r, state.callBotDelayMs));
      }
      if (state.callBotError) throw state.callBotError;
    } finally {
      state.calls.botInFlight--;
    }
    return {
      answer: "mock bot answer",
      source: "mock",
      model: "mock-model",
      elapsed: state.callBotDelayMs / 1000,
      usage: { prompt: 1, output: 1, total: 2 },
      chat_engine: "legacy",
      request_id: "req-mock-1",
      ...(state.callBotProducts ? { products: state.callBotProducts } : {}),
    };
  };
}

export function makeGetSystemConfigMock(state) {
  return async function getSystemConfig() {
    return { ...state.config };
  };
}
export const shouldUseChatV2 = async () => false;
export const shouldUseChatV3 = async () => false;
export const getBotProductLimit = async () => 10;
