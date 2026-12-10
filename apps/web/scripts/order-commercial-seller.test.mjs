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
  const moduleRequire = (specifier) => aliases[specifier]
    ?? (specifier === "@/lib/customer-access"
      ? { customerAccessIds: async () => null, assertCustomerAccess: async () => {}, assertQuoteAccess: async () => {} }
      : require(specifier));
  Function("require", "module", "exports", compiled)(moduleRequire, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const vatCalculation = loadTypeScriptModule("../src/lib/vat-calculation.ts");
const receiptTypes = loadTypeScriptModule("../src/lib/receipt-types.ts");
const requestBody = loadTypeScriptModule("../src/lib/request-body.ts", { "@/lib/api-response": { ApiError } });
const orderPricing = loadTypeScriptModule("../src/lib/order-pricing.ts");
const orders = loadTypeScriptModule("../src/lib/orders.ts", {
  "@/lib/api-response": { ApiError },
  "@/lib/client-fiscal": { hasCompleteFiscalData: () => true },
  "@/lib/client-reactivation": { reactivateClientIfInactive: async () => {} },
  "@/lib/db": {},
  "@/lib/deliveries": {},
  "@/lib/delivery-times": {},
  "@/lib/fiscal": {},
  "@/lib/month-range": {},
  "@/lib/order-pricing": orderPricing,
  "@/lib/order-status": loadTypeScriptModule("../src/lib/order-status.ts"),
  "@/lib/pagination": {},
  "@/lib/presentation-pricing": loadTypeScriptModule("../src/lib/presentation-pricing.ts", { "@/lib/order-pricing": orderPricing }),
  "@/lib/pricing": {},
  "@/lib/product-pricing-sql": {},
  "@/lib/receipt-types": receiptTypes,
  "@/lib/request-body": requestBody,
  "@/lib/sales-source-sql": {},
  "@/lib/stock": {},
  "@/lib/stock-balance-sql": {},
  "@/lib/timezone": { localDateIso: () => "2026-12-10" },
  "@/lib/vat-calculation": vatCalculation,
  "@/lib/vendor-commissions": {},
});
const orderSeller = loadTypeScriptModule("../src/lib/order-seller.ts");

const customerId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const productId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const franciscoId = "11111111-1111-4111-8111-111111111111";
const matiasId = "22222222-2222-4222-8222-222222222222";
const operatorId = "33333333-3333-4333-8333-333333333333";

test("el pedido acepta un vendedor comercial distinto del operador que lo carga", () => {
  const input = orders.basicOrderInputFromBody({
    customerId,
    sellerId: franciscoId,
    productsJson: JSON.stringify([{ productId, quantity: 1, discount: 0 }]),
    priority: "media",
  });

  assert.equal(input.sellerId, franciscoId);
});

test("sin correccion manual se atribuye al vendedor propio que cerro el cliente", async () => {
  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: [{ id: matiasId, name: "Matias Ferrer" }], rowCount: 1 };
    },
  };

  const seller = await orders.resolveOrderCommercialSeller(
    client,
    1,
    "",
    { assigned_seller_id: franciscoId, origin_seller_id: matiasId },
    { id: operatorId, name: "Operador" },
  );

  assert.deepEqual(seller, { sellerId: matiasId, sellerName: "Matias Ferrer" });
  assert.deepEqual(queries[0].params[1], [matiasId]);
  assert.doesNotMatch(queries[0].sql, /ue\.role/i, "el rol operativo no debe borrar la responsabilidad comercial");
});

test("una correccion manual solo acepta un integrante activo de la empresa", async () => {
  const client = { query: async () => ({ rows: [], rowCount: 0 }) };

  await assert.rejects(
    orders.resolveOrderCommercialSeller(
      client,
      1,
      matiasId,
      { assigned_seller_id: franciscoId, origin_seller_id: null },
      { id: operatorId, name: "Operador" },
    ),
    (error) => error instanceof ApiError && error.status === 409 && /vendedor propio/i.test(error.message),
  );
});

test("una venta no puede suplir con seleccion manual una ficha sin vendedor propio", async () => {
  let queried = false;
  const client = { query: async () => {
    queried = true;
    return { rows: [{ id: franciscoId, name: "Francisco Valdes" }], rowCount: 1 };
  } };

  await assert.rejects(
    orders.resolveOrderCommercialSeller(
      client,
      1,
      franciscoId,
      { assigned_seller_id: franciscoId, origin_seller_id: null },
      { id: operatorId, name: "Operador" },
    ),
    (error) => error instanceof ApiError && error.status === 409 && /ficha del cliente/i.test(error.message),
  );
  assert.equal(queried, false);
});

test("la carga propone al vendedor propio y nunca al vendedor a cargo", () => {
  const activeSellers = [{ id: franciscoId }, { id: matiasId }];
  assert.equal(
    orderSeller.defaultOrderSellerId(
      { assignedSellerId: franciscoId, originSellerId: matiasId },
      activeSellers,
    ),
    matiasId,
  );
  assert.equal(
    orderSeller.defaultOrderSellerId(
      { assignedSellerId: franciscoId, originSellerId: operatorId },
      activeSellers,
    ),
    "",
  );
});
