import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

function loadTypeScriptModule(relativePath, aliases = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  const moduleRequire = (specifier) => aliases[specifier] ?? require(specifier);
  Function("require", "module", "exports", compiled)(moduleRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const rhythm = loadTypeScriptModule("../src/lib/customer-rhythm.ts");
const activityRow = (client_id, dates, enabled = true) => ({ client_id, dates, enabled, name: client_id, phone: "", seller: "" });
const expectedStats = (enabled, disabled, counts) => ({ total: enabled + disabled, enabled, disabled,
  commercial: { al_dia: 0, contactar: 0, riesgo: 0, perdido: 0, sin_historial: 0, ...counts } });

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const requestBody = loadTypeScriptModule("../src/lib/request-body.ts", {
  "@/lib/api-response": { ApiError },
});

const customers = loadTypeScriptModule("../src/lib/catalog-management.ts", {
  "@/lib/stock-balance-sql": { stockMovementDeltaSql: () => "0" },
  "@/lib/customer-segments": loadTypeScriptModule("../src/lib/customer-segments.ts"),
  "@/lib/customer-receipt-types": loadTypeScriptModule("../src/lib/customer-receipt-types.ts"),
  "@/lib/api-response": { ApiError },
  "@/lib/db": {
    clearReadQueryCache: () => undefined,
    queryWithCompanyContext: async () => ({ rows: [] }),
    withCompanyContext: async () => undefined,
  },
  "@/lib/order-pricing": { resolvePriceListName: (value) => value },
  "@/lib/pagination": { parsePagination: () => ({ page: 1, pageSize: 25, offset: 0 }) },
  "@/lib/receipt-types": loadTypeScriptModule("../src/lib/receipt-types.ts"),
  "@/lib/request-body": requestBody,
});

const completeRemito = {
  name: "Cliente completo",
  businessName: "Cliente Completo SAS",
  taxId: "30718888009",
  vatCondition: "Responsable Inscripto",
  phone: "3515555555",
  address: "Av. Siempre Viva 123",
  city: "Cordoba",
  province: "Cordoba",
  priceList: "LISTA 1",
  receiptType: "Remito",
  seller: "Matias",
  assignedSeller: "Lucas",
  businessSegment: "Restaurante",
};

test("el alta rechaza fichas sin todos los datos maestros obligatorios", () => {
  for (const field of ["businessName", "taxId", "vatCondition", "phone", "address", "city", "province", "priceList", "seller", "assignedSeller", "businessSegment"]) {
    const input = customers.customerInputFromBody({ ...completeRemito, [field]: "" });
    assert.throws(
      () => customers.validateNewCustomerInput(input),
      (error) => error instanceof ApiError && error.status === 400,
      `debería rechazar ${field}`,
    );
  }
  assert.doesNotThrow(() => customers.validateNewCustomerInput(customers.customerInputFromBody(completeRemito)));
});

test("el alta resuelve vendedor propio y vendedor a cargo entre miembros activos", async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [
        { id: "11111111-1111-4111-8111-111111111111", requested_name: "Matias" },
        { id: "22222222-2222-4222-8222-222222222222", requested_name: "Lucas" },
      ] };
    },
  };
  assert.deepEqual(await customers.resolveActiveCustomerOwners(client, 7, "Matias", "Lucas"), {
    originSellerId: "11111111-1111-4111-8111-111111111111",
    assignedSellerId: "22222222-2222-4222-8222-222222222222",
  });
  assert.deepEqual(calls[0].params, [7, ["Matias", "Lucas"]]);
});

test("una ficha con factura exige razón social, identificación fiscal y condición de IVA", () => {
  const invoice = { ...completeRemito, receiptType: "Factura A", businessName: "", taxId: "", vatCondition: "" };
  assert.throws(
    () => customers.validateNewCustomerInput(customers.customerInputFromBody(invoice)),
    /razón social/i,
  );
  assert.throws(
    () => customers.validateNewCustomerInput(customers.customerInputFromBody({ ...invoice, businessName: "Cliente SA" })),
    /CUIT\/DNI/i,
  );
  assert.throws(
    () => customers.validateNewCustomerInput(customers.customerInputFromBody({ ...invoice, businessName: "Cliente SA", taxId: "30718888009" })),
    /condición de IVA/i,
  );
  assert.doesNotThrow(() => customers.validateNewCustomerInput(customers.customerInputFromBody({
    ...invoice,
    businessName: "Cliente SA",
    taxId: "30-71888800-9",
    vatCondition: "Responsable Inscripto",
  })));
});

test("tabla y contadores clasifican la misma cartera con habilitación independiente del ritmo", async () => {
  const calls = [];
  const statsModule = loadTypeScriptModule("../src/lib/customer-database-stats.ts", {
    "@/lib/db": {
      queryWithCompanyContext: async (companyId, sql, params) => {
        calls.push({ companyId, sql, params });
        return {
          rows: [
            activityRow("a", ["2026-11-07", "2026-11-27"], false),
            activityRow("b", ["2026-09-02", "2026-09-22", "2026-10-12"]),
            activityRow("c", ["2026-11-01"]),
            activityRow("d", []),
          ],
        };
      },
    },
    "@/lib/order-status": { normalizedOrderStatusSql: () => "NORMALIZED_STATUS" },
    "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "CANONICAL_SOURCE" },
    "@/lib/timezone": { localDateIso: () => "2026-11-27" },
    "@/lib/customer-rhythm": rhythm,
  });

  const result = await statsModule.getCustomerDatabaseActivity(7, null, "2026-11-27");
  assert.deepEqual(result.stats, expectedStats(3, 1, { al_dia: 1, perdido: 1, sin_historial: 2 }));
  assert.equal(result.byId.a.state, "al_dia");
  assert.equal(result.byId.a.enabled, false);
  assert.equal(result.byId.b.state, "perdido");
  assert.equal(result.byId.b.enabled, true);
  const lost = statsModule.filterCustomerActivity(result, "inactivo", "perdido");
  assert.deepEqual(Object.keys(lost.byId), ["b"]);
  assert.deepEqual(lost.stats, expectedStats(1, 0, { perdido: 1 }));
  assert.deepEqual(statsModule.filterCustomerActivity(result, "activo", "perdido").stats, expectedStats(0, 0, {}));
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(result, "activo").byId), ["a", "c"]);
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(result, "inactivo").byId), ["b", "d"]);
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(result, "riesgo").byId), []);
  for (const state of ["al_dia", "contactar"]) assert.equal(statsModule.customerActivityStatus(state), "activo");
  assert.equal(statsModule.customerActivityStatus("sin_historial"), "inactivo");
  assert.equal(statsModule.customerActivityStatus("sin_historial", 0, 0), "inactivo");
  assert.equal(statsModule.customerActivityStatus("sin_historial", 1, 30), "activo");
  assert.equal(statsModule.customerActivityStatus("sin_historial", 1, 31), "inactivo");
  assert.equal(statsModule.customerActivityStatus("sin_historial", 1, 200), "inactivo");
  assert.deepEqual(statsModule.customerStatusCounts(result), { activo: 2, riesgo: 0, inactivo: 2, habitual: 0 });
  assert.equal(statsModule.hasMonthlyPurchases(["2026-09-01", "2026-10-31", "2026-11-01"], "2026-12-22"), false);
  assert.equal(statsModule.hasMonthlyPurchases(["2026-11-13", "2026-12-01"], "2026-12-22"), true);
  assert.equal(statsModule.hasMonthlyPurchases(["2026-10-01", "2026-12-01"], "2026-12-22"), false);
  assert.equal(statsModule.hasMonthlyPurchases(["2026-12-01", "2026-12-15"], "2026-12-22"), false);
  assert.equal(statsModule.hasMonthlyPurchases(["2026-11-13", "2026-12-23"], "2026-12-22"), false);
  assert.equal(statsModule.hasMonthlyPurchases(["2025-12-31", "2026-01-01"], "2026-01-01"), true);
  assert.equal(statsModule.hasMonthlyPurchases(["2025-11-01", "2025-12-31"], "2026-01-01"), false);
  const recentRegulars = statsModule.summarizeCustomerActivity([
    activityRow("costa", ["2026-10-01", "2026-10-06", "2026-10-08", "2026-10-15", "2026-10-22", "2026-10-23", "2026-10-29", "2026-11-03", "2026-11-06", "2026-11-11", "2026-11-13", "2026-11-18", "2026-11-25", "2026-11-26", "2026-12-02", "2026-12-09", "2026-12-17", "2026-12-18"]),
    activityRow("celen", ["2026-11-13", "2026-11-19", "2026-12-07", "2026-12-15", "2026-12-22"]),
  ], "2026-12-22");
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(recentRegulars, "activo", undefined, true).byId), ["costa", "celen"]);
  assert.deepEqual(statsModule.customerStatusCounts(recentRegulars), { activo: 2, riesgo: 0, inactivo: 0, habitual: 2 });
  const monthlyRisk = statsModule.summarizeCustomerActivity([activityRow("monthly-risk", ["2026-09-01", "2026-10-01", "2026-11-01"])], "2026-12-22");
  assert.equal(monthlyRisk.byId["monthly-risk"].state, "riesgo");
  assert.equal(monthlyRisk.byId["monthly-risk"].habitual, false, "la compra mensual pasada no incluye a clientes en riesgo entre los activos habituales");
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(monthlyRisk, "activo", undefined, true).byId), []);
  assert.equal(statsModule.customerActivityStatus("riesgo"), "riesgo");
  assert.equal(statsModule.customerActivityStatus("perdido"), "inactivo");
  const atRisk = { ...result, byId: { risk: { ...result.byId.b, client_id: "risk", state: "riesgo" } } };
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(atRisk, "riesgo").byId), ["risk"]);
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(atRisk, "activo").byId), []);
  assert.deepEqual(Object.keys(statsModule.filterCustomerActivity(atRisk, "inactivo").byId), []);
  assert.deepEqual(statsModule.normalizeCustomerFilters("enabled"), { status: undefined, commercial: undefined });
  assert.deepEqual(statsModule.filterCustomerActivity(result, "invalid", "invalid"), result);
  assert.deepEqual(statsModule.filterCustomerActivity(result, undefined, "sin_historial").stats, expectedStats(2, 0, { sin_historial: 2 }));
  assert.equal(result.stats.total, 4, "filtrar no modifica el alcance original");
  assert.equal(Object.values(result.stats.commercial).reduce((sum, count) => sum + count, 0), result.stats.total);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].companyId, 7);
  assert.deepEqual(calls[0].params, [7, "2026-11-27"]);
  assert.match(calls[0].sql, /CANONICAL_SOURCE/);
  assert.match(calls[0].sql, /NORMALIZED_STATUS/);
  assert.match(calls[0].sql, /sale_date <= \$2::date/);
});

test("los indicadores respetan el alcance de clientes permitido sin paginación", async () => {
  const calls = [];
  const statsModule = loadTypeScriptModule("../src/lib/customer-database-stats.ts", {
    "@/lib/db": {
      queryWithCompanyContext: async (companyId, sql, params) => {
        calls.push({ companyId, sql, params });
        return { rows: [activityRow("permitido", ["2026-11-01"])] };
      },
    },
    "@/lib/order-status": { normalizedOrderStatusSql: () => "NORMALIZED_STATUS" },
    "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "CANONICAL_SOURCE" },
    "@/lib/timezone": { localDateIso: () => "2026-11-27" },
    "@/lib/customer-rhythm": rhythm,
  });

  assert.deepEqual(
    await statsModule.getCustomerDatabaseStats(7, ["permitido"], "2026-11-27"),
    expectedStats(1, 0, { sin_historial: 1 }),
  );
  assert.deepEqual(calls[0].params, [7, "2026-11-27", ["permitido"]]);
  assert.match(calls[0].sql, /c\.id = ANY\(\$3::uuid\[\]\)/);
  const filtered = await statsModule.getCustomerDatabaseActivity(7, ["permitido"], "2026-11-27", { query: "A%_", businessSegment: "Restaurante" });
  assert.equal(filtered.stats.total, 1);
  assert.deepEqual(calls[1].params, [7, "2026-11-27", ["permitido"], "%A\\%\\_%", "Restaurante"]);
  assert.match(calls[1].sql, /c\.business_segment = \$5/);
  assert.match(calls[1].sql, /c\.display_name ILIKE \$4/);
  assert.deepEqual(await statsModule.getCustomerDatabaseStats(7, [], "2026-11-27"), expectedStats(0, 0, {}));
  assert.equal(calls.length, 2, "cartera vacía no consulta clientes de terceros");
});

test("seguimiento y directorio usan idénticos estados y fechas de compra", async () => {
  const statsModule = loadTypeScriptModule("../src/lib/customer-database-stats.ts", {
    "@/lib/db": { queryWithCompanyContext: async () => ({ rows: [activityRow("intercountry", [
      "2026-01-30", "2026-02-24", "2026-03-12", "2026-04-16", "2026-05-07", "2026-06-04", "2026-07-06",
    ])] }) },
    "@/lib/order-status": { normalizedOrderStatusSql: () => "NORMALIZED_STATUS" },
    "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "CANONICAL_SOURCE" },
    "@/lib/timezone": { localDateIso: () => "2026-12-22" },
    "@/lib/customer-rhythm": rhythm,
  });
  const followUp = loadTypeScriptModule("../src/lib/customer-follow-up.ts", {
    "@/lib/customer-database-stats": statsModule,
    "@/lib/customer-rhythm": rhythm,
    "@/lib/db": {},
    "@/lib/order-status": {},
    "@/lib/sales-source-sql": {},
    "@/lib/timezone": { localDateIso: () => "2026-12-22" },
  });
  const [directory, commercial] = await Promise.all([
    statsModule.getCustomerDatabaseActivity(1, null), followUp.getCustomerFollowUp(1),
  ]);
  assert.deepEqual(commercial.counts, directory.stats.commercial);
  assert.equal(commercial.groups.perdido[0].lastPurchase, "2026-07-06");
  assert.equal(commercial.groups.perdido[0].delayDays, 141);
});
