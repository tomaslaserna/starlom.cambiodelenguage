import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
class RecoverableTirraActionError extends ApiError {}
function executeModule(aliases) {
  const m = { exports: {} };
  const source = readFileSync(
    new URL("../src/lib/supervisor-lab/action-execution.ts", import.meta.url),
    "utf8",
  );
  const code = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  Function(
    "require",
    "module",
    "exports",
    code,
  )((key) => aliases[key] ?? require(key), m, m.exports);
  return m.exports;
}
test("dos propuestas distintas del mismo negocio no pueden pasar simultáneamente la detección e insertar", async () => {
  const rows = [],
    locks = new Map();
  const api = executeModule({
    "server-only": {},
 "@/lib/prospect-base": {syncProspectAssignmentWithClient:async()=>{}},
    "@/lib/api-response": { ApiError },
    "@/lib/tirra-capture-domain": {},
    "@/lib/prospect-assignment-core": {},
    "@/lib/tasks": {},
    "@/lib/route-auth": {
      CRM_READ_PERMISSION: {},
      sessionAllows: async () => true,
    },
    "@/lib/supervisor-lab/action-proposals": { RecoverableTirraActionError },
    "@/lib/leads": {
      findLeadDuplicatesWithClient: async () => {
        const found = rows.slice();
        await new Promise((r) => setImmediate(r));
        return found;
      },
      createLeadWithClient: async () => {
        const row = { id: String(rows.length + 1), name: "El Molino" };
        rows.push(row);
        return row;
      },
    },
  });
  const session = { companyId: 1, userId: "actor" };
  async function confirm(id) {
    const held = [];
    const client = {
      query: async (sql, params) => {
        if (sql.includes("pg_advisory_xact_lock")) {
          const key = JSON.stringify(params),
            previous = locks.get(key) ?? Promise.resolve();
          let release;
          const current = new Promise((r) => {
            release = r;
          });
          locks.set(
            key,
            previous.then(() => current),
          );
          await previous;
          held.push(release);
        }
        return { rows: [] };
      },
    };
    try {
      return await api.executeTirraAction(
        session,
        {
          id,
          actionType: "prospect_create",
          payload: { name: "El Molino", phone: "3511111111", email: "" },
        },
        { decision: "confirm" },
        client,
      );
    } finally {
      for (const release of held) release();
    }
  }
  const results = await Promise.allSettled([confirm("one"), confirm("two")]);
  assert.equal(rows.length, 1);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    results.filter((r) => r.status === "rejected" && r.reason.status === 409)
      .length,
    1,
  );
});
