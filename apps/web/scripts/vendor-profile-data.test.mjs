import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadTypeScriptModule(relativePath, aliases = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  const moduleRequire = (specifier) => aliases[specifier] ?? require(specifier);
  Function("require", "module", "exports", compiled)(moduleRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sellerId = "11111111-1111-4111-8111-111111111111";
const customerIds = {
  remembranza: "8f23e06f-7579-4ba7-ac5f-95a98192a782",
  raineri: "53b155fd-a4b8-4882-8a6d-4d18a8ea5c36",
  hornito: "f7e9ffd0-16c8-4043-972f-4080003eb3d9",
};

const ownSalesRows = [
  { sale_id: "a4cdc79e-0573-4677-8fa7-24d23ccbb57a", sale_number: "P-0394", client_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", client_name: "CASA RODRI", delivered_on: "2026-12-10", gross_total: "49221.08" },
  { sale_id: "a310eb8a-7fd4-4e10-aebd-d289c962c2bd", sale_number: "P-0371", client_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", client_name: "Le Parc", delivered_on: "2026-12-03", gross_total: "176880.07" },
  { sale_id: "4696f78b-89de-4419-ba60-e42fbef8e58c", sale_number: "P-0356", client_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", client_name: "CONSUMIDOR FINAL", delivered_on: "2026-12-01", gross_total: "40699.38" },
];

const crmMissions = loadTypeScriptModule("../src/lib/crm-missions.ts");

async function queryWithCompanyContext(_companyId, sql) {
  if (/FROM sales s[\s\S]*c\.origin_seller_id = \$2::uuid/.test(sql)) return { rows: ownSalesRows };
  if (sql.includes("FROM profiles p JOIN usuario_empresa")) return { rows: [{ id: sellerId, name: "Augusto Finocchietti" }] };
  if (sql.includes("AS closed_clients")) return { rows: [{ closed_clients: "0", own_clients: "39", assigned_clients: "5", active_quotes: "3", assigned_to_close: "2" }] };
  if (sql.includes("FROM vendor_commission_entries vce")) return { rows: [] };
  if (sql.includes("SELECT c.id::text FROM clients c")) return { rows: Object.values(customerIds).map((id) => ({ id })) };
  if (sql.includes("s.seller_id IS NULL")) return { rows: [{ count: "0" }] };
  if (sql.includes("vendor_commission_events")) return { rows: [{ released: "0" }] };
  if (sql.includes("SELECT score::text")) return { rows: [] };
  if (sql.includes("SELECT DISTINCT ON (date_trunc('month', period_end))")) return { rows: [] };
  if (sql.includes("FROM vendor_portfolio_events")) return { rows: [] };
  throw new Error(`Unexpected profile query: ${sql.slice(0, 120)}`);
}

const profile = loadTypeScriptModule("../src/lib/vendor-profile.ts", {
  "@/lib/api-response": { ApiError },
  "@/lib/crm-missions": crmMissions,
  "@/lib/customer-follow-up": {
    getCustomerFollowUp: async () => ({
      groups: {
        contactar: [
          { customerId: customerIds.remembranza, customerName: "REMEMBRANZA", phone: "", daysSinceLastPurchase: 45, averageDays: 30, expectedNextPurchase: "2026-12-01", lastPurchase: "2026-10-26" },
          { customerId: customerIds.raineri, customerName: "RAINERI PELUQUERIA", phone: "", daysSinceLastPurchase: 60, averageDays: 45, expectedNextPurchase: "2026-11-25", lastPurchase: "2026-10-11" },
          { customerId: customerIds.hornito, customerName: "FABRICA: EL HORNITO SANTIAGUEÑO", phone: "", daysSinceLastPurchase: 32, averageDays: 28, expectedNextPurchase: "2026-12-06", lastPurchase: "2026-11-08" },
        ],
        riesgo: [],
        perdido: [],
      },
    }),
  },
  "@/lib/db": { queryWithCompanyContext },
  "@/lib/order-status": loadTypeScriptModule("../src/lib/order-status.ts"),
  "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "CANONICAL_SALE" },
  "@/lib/sales-vat": { adjustedSalesAmountSql: () => "ADJUSTED_TOTAL" },
  "@/lib/route-auth": {
    COMMISSIONS_ALL_READ_PERMISSION: {},
    COMMISSIONS_OWN_READ_PERMISSION: {},
    sessionAllows: async () => true,
  },
  "@/lib/sales-missions": {
    getSalesMissionStates: async () => ({
      [`client-${customerIds.remembranza}`]: { missionKey: `client-${customerIds.remembranza}`, lastCompletedAt: "2026-12-10", nextFollowupOn: "2027-01-31", purchaseAfterCompletion: false, resolution: "completed" },
      [`client-${customerIds.raineri}`]: { missionKey: `client-${customerIds.raineri}`, lastCompletedAt: "2026-12-10", nextFollowupOn: "2026-12-10", purchaseAfterCompletion: false, resolution: "service_rejected" },
      [`client-${customerIds.hornito}`]: { missionKey: `client-${customerIds.hornito}`, lastCompletedAt: "2026-12-09", nextFollowupOn: "2026-12-11", purchaseAfterCompletion: false, resolution: "completed" },
    }),
  },
  "@/lib/timezone": { localDateIso: () => "2026-12-10" },
  "@/lib/vendor-commissions": { ensureVendorCommissionBackfill: async () => undefined },
  "@/lib/vendor-score": { ensureVendorScoreSnapshot: async () => undefined },
  "@/lib/crm": {
    getVendorClients: async () => ({
      groups: { al_dia: [], contactar: [], riesgo: [], perdido: [], sin_historial: [] },
      counts: { al_dia: 0, contactar: 0, riesgo: 0, perdido: 0, sin_historial: 0 },
      zonas: [],
    }),
  },
});

test("el perfil usa las ventas entregadas del vendedor propio aunque no tenga comisiones", async () => {
  const dashboard = await profile.getVendorProfileDashboard({
    companyId: 1,
    userId: sellerId,
    username: "augusto",
    displayName: "Augusto Finocchietti",
  });

  assert.equal(dashboard.kpis.monthSalesCount, 3);
  assert.equal(dashboard.kpis.monthSales, 266800.53);
  assert.deepEqual(dashboard.ownSalesThisMonth, [
    { saleId: ownSalesRows[0].sale_id, saleNumber: "P-0394", clientId: ownSalesRows[0].client_id, clientName: "CASA RODRI", deliveredOn: "2026-12-10", grossTotal: 49221.08 },
    { saleId: ownSalesRows[1].sale_id, saleNumber: "P-0371", clientId: ownSalesRows[1].client_id, clientName: "Le Parc", deliveredOn: "2026-12-03", grossTotal: 176880.07 },
    { saleId: ownSalesRows[2].sale_id, saleNumber: "P-0356", clientId: ownSalesRows[2].client_id, clientName: "CONSUMIDOR FINAL", deliveredOn: "2026-12-01", grossTotal: 40699.38 },
  ]);
});

test("el perfil cuenta solamente las recompras que siguen visibles en Misiones", async () => {
  const dashboard = await profile.getVendorProfileDashboard({
    companyId: 1,
    userId: sellerId,
    username: "augusto",
    displayName: "Augusto Finocchietti",
  });

  assert.equal(dashboard.kpis.customersToRepurchase, 0);
});

test("la consulta de ventas propias comparte fuente canonica y total ajustado con la carrera", async () => {
  const source = readFileSync(new URL("../src/lib/vendor-profile.ts", import.meta.url), "utf8");
  assert.match(source, /canonicalSalesSourceSql\("s"\)/);
  assert.match(source, /adjustedSalesAmountSql\("s\.total_amount", "s"\)/);
  assert.match(source, /getVendorClients\(targetSellerSession\)/);
});
