import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import * as daily from "../src/lib/administration-daily-core.ts";
import * as inputs from "../src/lib/finance-inputs.ts";
import { obligationFixtureSql } from "../src/lib/cost-obligations-fixture.ts";

const require = createRequire(import.meta.url);
const date = "2026-11-24";
const session = { companyId: 1, userId: "11111111-1111-4111-8111-111111111111" };

function load(file, dependencies) {
  const source = readFileSync(new URL("../src/" + file, import.meta.url), "utf8");
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const mod = { exports: {} };
  Function(
    "require",
    "module",
    "exports",
    js,
  )(
    (id) => dependencies[id] ?? (id.startsWith("node:") || id === "react/jsx-runtime" ? require(id) : {}),
    mod,
    mod.exports,
  );
  return mod.exports;
}
function* elements(tree) {
  if (Array.isArray(tree)) {
    for (const item of tree) yield* elements(item);
  } else if (tree?.props) {
    yield tree;
    yield* elements(tree.props.children);
  }
}
function formFields(form) {
  const data = new FormData();
  for (const { props } of elements(form)) {
    if (props.name && props.type !== "checkbox")
      data.set(props.name, props.value ?? props.defaultValue ?? "");
  }
  return data;
}
async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(obligationFixtureSql);
  await db.exec(
    readFileSync(
      new URL("../../../supabase/migrations/20261016130345_outgoing_echeqs.sql", import.meta.url),
      "utf8",
    ),
  );
  const dependencies = {
    "@/lib/route-auth": { requireApiSession: async () => session, sessionAllows: async () => true },
    "@/lib/auth": { requireStaffSession: async () => session },
    "@/lib/page-auth": { requirePagePermission: async () => {} },
    "@/lib/format": { formatCurrency: String, formatDate: String, formatNumber: String },
    "@/lib/period-range": { periodLabel: String },
    "@/lib/timezone": { localDateIso: () => date },
    "next/cache": { revalidatePath: () => {} },
    "next/navigation": { redirect: () => {} },
    "@/lib/db": {
      withCompanyContext: (id, callback) => {
        assert.equal(id, session.companyId);
        return db.transaction(callback);
      },
    },
    "./administration-daily-core": daily,
    "@/lib/finance-inputs": inputs,
  };
  dependencies["@/lib/api-response"] = load("lib/api-response.ts", dependencies);
  dependencies["@/lib/storage"] = load("lib/storage.ts", dependencies);
  dependencies["./administration-routes"] = load("app/administration/administration-routes.ts", dependencies);
  dependencies["@/lib/finance"] = {
    ...load("lib/finance.ts", dependencies),
    getTreasuryBalances: async () => ({
      accounts: [{ accountId: "1", account: "Banco", accountType: "bank" }],
      meta: {},
    }),
    getCashMovements: async () => ({ data: [] }),
  };
  return { db, dependencies };
}

test("cash form retries submit one manual movement and a fresh form can post a second equal movement", async (t) => {
  const { db, dependencies } = await setup(t);
  const actions = load("app/cash/actions.ts", dependencies);
  const { default: page } = load("app/cash/page.tsx", { ...dependencies, "./actions": actions });
  async function submission() {
    const form = [...elements(await page())].find(
      (e) => e.type === "form" && e.props.action === actions.createCashMovementAction,
    );
    const data = formFields(form);
    for (const [key, value] of Object.entries({
      accountId: "1",
      direction: "entrada",
      amount: "50",
      date,
      concept: "Caja",
    }))
      data.set(key, value);
    return { data, send: () => form.props.action(data) };
  }
  const first = await submission();
  await first.send();
  await first.send();
  const posted = async () =>
    (
      await db.query("SELECT source_id FROM admin_treasury_movements WHERE source_id<>'' ORDER BY id")
    ).rows.map((r) => r.source_id);
  assert.deepEqual(await posted(), [first.data.get("requestId")]);
  const second = await submission();
  await second.send();
  assert.notEqual(second.data.get("requestId"), first.data.get("requestId"));
  assert.deepEqual(await posted(), [first.data.get("requestId"), second.data.get("requestId")]);
  second.data.delete("requestId");
  await assert.rejects(second.send(), /identificador/i);
  assert.equal((await posted()).length, 2);
});

test("outgoing cheque debit lives in the unified obligations flow with a signed overdraft retry", () => {
  const action = readFileSync(new URL("../src/app/administration/obligations/actions.ts", import.meta.url), "utf8");
  const panel = readFileSync(new URL("../src/app/administration/obligations/payment-panel.tsx", import.meta.url), "utf8");
  assert.match(action, /settleOutgoingEcheq/);
  assert.match(action, /issueTreasuryOverdraftChallenge/);
  assert.match(action, /verifyTreasuryOverdraftChallenge/);
  assert.match(panel, /state\.status === "confirm-negative"/);
  assert.match(panel, /name="allowNegativeConfirmed"/);
  assert.match(panel, /Confirmar débito/);
});
