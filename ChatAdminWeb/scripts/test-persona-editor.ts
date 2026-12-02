import assert from "node:assert/strict";
import { register } from "node:module";

register(new URL("./test-phase9-dispatch-hooks.mjs", import.meta.url));
process.env.ADMIN_JWT_SECRET = "persona-test-only-jwt-nonsecret";
process.env.CHATBOT_INTERNAL_SECRET = "persona-test-only-internal-nonsecret";

async function main() {
  const { fakeColl } = await import("./test-phase9-dispatch-mocks.mjs");
  const jwt = await import("../src/backend/lib/jwt");
  const { NextRequest } = await import("next/server");
  const { POST } = await import("../src/app/api/persona/route");
  const { PATCH } = await import("../src/app/api/persona/[id]/route");
  const { token } = await jwt.createSessionToken("persona-admin");
  fakeColl("sessions").push({ token_hash: jwt.hashToken(token), admin_id: "persona-admin", revoked: false });
  fakeColl("admins").push({ admin_id: "persona-admin", active: true, role: "admin" });
  const request = (method: string, body: object) => new NextRequest("http://localhost/api/persona", {
    method, headers: { "content-type": "application/json", cookie: `cc_session=${token}` },
    body: JSON.stringify(body),
  });
  const initial = { shopname: "Persona Shop", platform: "shopee", bot_name: "ผู้ช่วย", notes: "ข้อมูลเดิม" };
  const style = { persona_text: "สุภาพ", friendliness: 0, length: "long", detail_level: 72, voice: "female" };
  const created = await POST(request("POST", { ...initial, ...style }));
  assert.equal(created.status, 201);
  const saved = await created.json();
  for (const [key, value] of Object.entries(style)) assert.equal(saved[key], value, key);
  const params = { params: Promise.resolve({ id: saved.persona_id }) };
  const invalid = await PATCH(request("PATCH", { detail_level: 101 }), params);
  assert.equal(invalid.status, 400);
  const patched = await PATCH(request("PATCH", { persona_text: "", detail_level: 0 }), params);
  assert.equal(patched.status, 200);
  const updated = await patched.json();
  assert.equal(updated.persona_text, "");
  assert.equal(updated.detail_level, 0);
  assert.equal(updated.voice, "female");
  assert.equal(updated.notes, "ข้อมูลเดิม");
  const legacy = await POST(request("POST", { ...initial, bot_name: "ชื่อใหม่" }));
  assert.equal(legacy.status, 201);
  assert.equal((await legacy.json()).voice, "female");
  const oldShop = await POST(request("POST", { ...initial, shopname: "Legacy Shop" }));
  assert.equal(oldShop.status, 201);
  const oldPersona = await oldShop.json();
  assert.equal(oldPersona.notes, "ข้อมูลเดิม");
  assert.equal(oldPersona.persona_text, undefined);
  const toggled = await PATCH(request("PATCH", { enabled: false }), params);
  assert.equal(toggled.status, 200);
  const rows: { persona_id: string; voice?: string }[] = fakeColl("shop_personas");
  assert.equal(rows.find((row) => row.persona_id === saved.persona_id)?.voice, "female");
  console.log("PASS persona create, validation, partial update, and legacy write");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
