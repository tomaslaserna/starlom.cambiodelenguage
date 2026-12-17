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

test("pendiente de entrega suma pedidos cargados y confirmados de toda la empresa", async () => {
  const calls = [];
  const pendingDelivery = loadTypeScriptModule("../src/lib/sales-pending-delivery.ts", {
    "@/lib/db": {
      queryWithCompanyContext: async (companyId, sql, params) => {
        calls.push({ companyId, sql, params });
        return { rows: [{ total: "123456.78" }] };
      },
    },
    "@/lib/order-status": { normalizedOrderStatusSql: () => "NORMALIZED_ORDER_STATUS" },
    "@/lib/sales-source-sql": { canonicalSalesSourceSql: () => "CANONICAL_SALE" },
  });

  assert.equal(await pendingDelivery.getPendingDeliveryTotal(7), 123456.78);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].companyId, 7);
  assert.deepEqual(calls[0].params, [7]);
  assert.match(calls[0].sql, /SUM\(COALESCE\(s\.total_amount, 0\)\)/i);
  assert.match(calls[0].sql, /NORMALIZED_ORDER_STATUS\s+IN\s+\('cargado',\s*'confirmado'\)/i);
  assert.match(calls[0].sql, /CANONICAL_SALE/i);
});

test("registro de ventas muestra el importe pendiente de entrega", () => {
  const page = readFileSync(new URL("../src/app/sales/page.tsx", import.meta.url), "utf8");
  assert.match(page, /getPendingDeliveryTotal\(session\.companyId\)/);
  assert.match(page, /label="Pendiente de entrega"/);
  assert.match(page, /value=\{formatCurrency\(pendingDeliveryTotal\)\}/);
  assert.doesNotMatch(page, /label="Pendiente de cobro"/);
  assert.doesNotMatch(page, /summary\.pending/);
});
