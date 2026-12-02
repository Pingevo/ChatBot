import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { adminAuditRequestId, auditMutation } from "../src/backend/service/adminRequestAudit";

async function main() {
  const req = new NextRequest("http://test/api/persona/p1?token=must-not-be-logged", {
    method: "PATCH", body: JSON.stringify({ actor: "pretender", password: "must-not-be-logged" }),
  });
  const identify = async () => ({ admin_id: "signed-in-admin", role: "admin" });
  let calls = 0;
  const writes: unknown[] = [];
  const audited = auditMutation("/api/persona/[id]", async () => {
    calls++;
    assert.ok(adminAuditRequestId.getStore());
    return Response.json({}, { status: 409 });
  }, {
    identify,
    write: async (stage, evidence, status) => {
      assert.equal(evidence.actor, "signed-in-admin");
      assert.deepEqual(evidence.targets, { id: "p1" });
      assert.ok(!JSON.stringify(evidence).includes("must-not-be-logged"));
      writes.push([stage, evidence.request_id, status]);
    },
  });
  assert.equal((await audited(req)).status, 409);
  assert.equal(calls, 1);
  const [start, finish] = writes as [string, string, number | undefined][];
  assert.deepEqual(start, ["started", finish[1], undefined]);
  assert.deepEqual(finish, ["finished", start[1], 409]);

  const unavailable = auditMutation("/api/persona/[id]", async () => {
    throw new Error("handler must not run without evidence");
  }, { identify, write: async () => { throw new Error("Mongo unavailable"); } });
  assert.equal((await unavailable(req)).status, 503);

  const failed = auditMutation("/api/persona/[id]", async () => {
    throw new Error("mutation failure");
  }, { identify, write: async (stage, _evidence, status) => {
    if (stage === "finished") assert.equal(status, 500);
  } });
  await assert.rejects(failed(req), /mutation failure/);

  const lostResult = auditMutation("/api/persona/[id]", async () => new Response(null, { status: 204 }), {
    identify, write: async (stage) => { if (stage === "finished") throw new Error("could not write outcome"); },
  });
  assert.equal((await lostResult(req)).status, 204);

  console.log("Admin request audit cases passed");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
