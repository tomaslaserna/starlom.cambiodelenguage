import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/portal-group-summary.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const mod = { exports: {} };
Function("module", "exports", compiled)(mod, mod.exports);
const { buildPortalGroupSummary } = mod.exports;

const clients = [
  { id: "c1", name: "Italy Centro", address: "", locality: "Cordoba" },
  { id: "c2", name: "Italy Cerro", address: "", locality: "Cordoba" },
  { id: "c3", name: "Italy Valle", address: "", locality: "Villa Allende" },
];

test("builds a group view without mixing branches", () => {
  const result = buildPortalGroupSummary({
    clients,
    balances: { c1: 120, c2: 0, c3: -20 },
    sales: [
      { client_id: "c1", date: "2026-12-10", status: "entregado", total: "1000" },
      { client_id: "c1", date: "2026-10-01", status: "entregado", total: "500" },
      { client_id: "c2", date: "2026-12-12", status: "pendiente", total: "900" },
      { client_id: "c2", date: "2026-09-01", status: "entregado", total: "300" },
    ],
    now: new Date("2026-12-17T12:00:00-03:00"),
  });

  assert.equal(result.balance, 100);
  assert.equal(result.deliveredTotal, 1800);
  assert.equal(result.deliveredLast90Days, 1500);
  assert.equal(result.activeBranches, 1);
  assert.equal(result.inactiveBranches, 2);
  assert.deepEqual(result.branches.map((branch) => branch.clientId), ["c1", "c2", "c3"]);
  assert.equal(result.branches[0].deliveredTotal, 1500);
  assert.equal(result.branches[0].deliveredLast90Days, 1500);
  assert.equal(result.branches[0].lastPurchaseDate, "2026-12-10");
  assert.equal(result.branches[0].status, "active");
  assert.equal(result.branches[1].deliveredTotal, 300);
  assert.equal(result.branches[1].status, "inactive");
  assert.equal(result.branches[2].deliveredTotal, 0);
  assert.equal(result.branches[2].status, "never");
});

test("ignores sales from clients outside the authorized membership list", () => {
  const result = buildPortalGroupSummary({
    clients: clients.slice(0, 1),
    balances: { c1: 10, intruder: 999999 },
    sales: [
      { client_id: "c1", date: "2026-12-01", status: "entregado", total: "50" },
      { client_id: "intruder", date: "2026-12-01", status: "entregado", total: "8000" },
    ],
    now: new Date("2026-12-17T12:00:00-03:00"),
  });
  assert.equal(result.balance, 10);
  assert.equal(result.deliveredTotal, 50);
  assert.equal(result.branches.length, 1);
});

test("portal source exposes the group view and does not truncate fiscal documents globally", () => {
  const api = readFileSync(new URL("../src/app/api/portal/summary/route.ts", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../src/app/portal/portal-app.tsx", import.meta.url), "utf8");
  assert.match(api, /buildPortalGroupSummary/);
  assert.doesNotMatch(api, /documents ORDER BY date DESC, created_at DESC LIMIT 200/);
  assert.match(ui, /Resumen de todas las sucursales/);
  assert.match(ui, /Sucursal con mayor consumo/);
  assert.match(ui, /Sin compras en 90 días/);
  assert.match(ui, /PORTAL_REFRESH_MS = 60_000/);
  assert.match(ui, /refreshOnVisible: true/);
});

test("portal order submission is idempotent and always creates an Operations request", () => {
  const route = readFileSync(new URL("../src/app/api/portal/order-builder/route.ts", import.meta.url), "utf8");
  assert.match(route, /pg_advisory_xact_lock\(83012, hashtext\(\$1\)\)/);
  assert.match(route, /event_type='request_submitted'/);
  assert.match(route, /channel='portal'/);
  assert.match(route, /INSERT INTO order_requests/);
  assert.match(route, /duplicate: true/);
});

test("one portal account can be linked to several branches without several defaults", () => {
  const actions = readFileSync(new URL("../src/app/customers/actions.ts", import.meta.url), "utf8");
  const detail = readFileSync(new URL("../src/app/customers/[id]/page.tsx", import.meta.url), "utf8");
  assert.match(actions, /NOT EXISTS \(SELECT 1 FROM customer_portal_memberships/);
  assert.match(detail, /branch_count/);
  assert.match(detail, /sucursales vinculadas/);
});
