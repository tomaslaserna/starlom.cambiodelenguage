import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ana = { companyId: 1, userId: id(1), username: "ana", displayName: "Ana Ruiz", role: "vendedor" };
const bruno = { companyId: 1, userId: id(2), username: "bruno", displayName: "Bruno Paz", role: "vendedor" };
const admin = { ...ana, userId: id(3), username: "admin", displayName: "Administrador", role: "administrador" };
const december = { from: "2026-12-01", to: "2026-12-31" };
const january = { from: "2027-01-01", to: "2027-01-31" };
const calls = [];
let db;

function loadPipeline() {
  const modules = new Map();
  const mocks = {
    "db": {
      queryWithCompanyContext(companyId, sql, params, options) {
        calls.push({ companyId, sql, params, options });
        return db.query(sql, params);
      },
    },
    "api-response": { ApiError: Error },
    "auth": { normalizeRole: (role) => role },
    "route-auth": {
      CUSTOMERS_ALL_READ_PERMISSION: { resource: "clientes", action: "ver_todos" },
      isFullAccessRole: (role) => ["administrador", "jefe"].includes(role),
      sessionAllows: async (session) => Boolean(session.crmGlobal),
      sessionCanUseCrm: async () => true,
    },
    // These modules are imported by crm.ts, outside the pipeline read path.
    "customer-accounts": {},
    "customer-follow-up": {},
    "pricing": {},
    "vendor-profile": {},
  };
  function load(specifier) {
    const name = specifier.replace(/^(?:@\/lib\/|\.\/)/, "").replace(/\.ts$/, "");
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name === "server-only") return {};
    if (modules.has(name)) return modules.get(name).exports;
    const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const compiled = { exports: {} };
    modules.set(name, compiled);
    Function("require", "module", "exports", outputText)(load, compiled, compiled.exports);
    return compiled.exports;
  }

  return load("sales-pipeline");
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE TABLE profiles (id uuid, full_name text, username text, email text);
    CREATE TABLE usuario_empresa (id_usuario uuid, empresa_id bigint, activo boolean);
    CREATE TABLE clients (
      id uuid, empresa_id bigint, display_name text, legal_name text, phone text,
      email text, seller_name text, origin_seller_id uuid, assigned_seller_id uuid, assigned_seller text
    );
    CREATE TABLE crm_leads (
      id uuid, empresa_id bigint, assigned_seller text, name text, phone text, email text,
      stage text, next_followup date, converted_client_id uuid, created_at timestamptz, updated_at timestamptz
    );
    CREATE TABLE quotes (
      id uuid, empresa_id bigint, quote_number text, client_id uuid, status text,
      seller_id uuid, created_by_profile_id uuid, converted_order_id uuid, client_name text,
      client_phone text, total_amount numeric, validity_days int, created_at timestamptz,
      updated_at timestamptz, approved_at timestamptz
    );
    CREATE TABLE sales (
      id uuid, empresa_id bigint, client_id uuid, seller_id uuid, seller_name text, client_name text,
      sale_number text, total_amount numeric, sale_date date, created_at timestamptz,
      status text, order_status text, source_sheet text
    );
    CREATE TABLE crm_sales_activities (
      id uuid, empresa_id bigint, seller_id uuid, customer_id uuid, lead_id uuid, activity_type text,
      outcome text, occurred_at timestamptz, next_followup date
    );
    CREATE TABLE sales_mission_completions (
      id uuid, empresa_id bigint, seller_id uuid, customer_id uuid, entity_id uuid, mission_kind text,
      mission_key text, completed_at timestamptz, next_followup_on date, resolution text
    );
    INSERT INTO profiles VALUES
      ('${id(1)}', 'Ana Ruiz', 'ana', 'ana@example.test'),
      ('${id(2)}', 'Bruno Paz', 'bruno', 'bruno@example.test'),
      ('${id(3)}', 'Administrador', 'admin', 'admin@example.test'),
      ('${id(4)}', 'Otra Empresa', 'otro', 'otro@example.test');
    INSERT INTO usuario_empresa VALUES
      ('${id(1)}', 1, true), ('${id(2)}', 1, true), ('${id(3)}', 1, true), ('${id(4)}', 2, true);
    INSERT INTO clients VALUES
      ('${id(10)}', 1, 'La Estación', NULL, '1142345678', 'estacion@example.test',
        'Bruno Paz', '${id(2)}', '${id(1)}', 'Ana Ruiz'),
      ('${id(11)}', 1, 'Cliente de Ana', NULL, NULL, NULL,
        'ana', '${id(1)}', '${id(1)}', 'Ana Ruiz'),
      ('${id(12)}', 1, 'Cliente exclusivo de Bruno', NULL, NULL, NULL,
        'bruno', '${id(2)}', '${id(2)}', 'Bruno Paz'),
      ('${id(13)}', 2, 'Cliente de otra empresa', NULL, NULL, NULL,
        'ana', '${id(1)}', '${id(1)}', 'Ana Ruiz');
    INSERT INTO crm_leads VALUES
      ('${id(20)}', 1, 'Ana', 'Prospecto legado', NULL, NULL, 'contactado', NULL, NULL, NULL, NULL),
      ('${id(21)}', 1, 'Bruno', 'Prospecto de Bruno', '1123456789', NULL, 'nuevo', NULL, NULL,
        '2026-10-01 10:00-03', '2026-10-01 10:00-03'),
      ('${id(22)}', 1, 'Ana Ruiz', 'Lead convertido', NULL, NULL, 'convertido', NULL, '${id(11)}',
        '2026-10-01 10:00-03', '2026-12-20 00:15-03'),
      ('${id(23)}', 1, 'Ana Ruiz', 'Lead descartado en noviembre', NULL, NULL, 'descartado', NULL, NULL,
        '2026-10-01 10:00-03', '2026-12-01 01:30Z'),
      ('${id(24)}', 2, 'Ana Ruiz', 'Lead de otra empresa', NULL, NULL, 'nuevo', NULL, NULL, NOW(), NOW()),
      ('${id(25)}', 1, NULL, 'Prospecto sin datos', NULL, NULL, 'nuevo', NULL, NULL, NULL, NULL);
    INSERT INTO quotes VALUES
      ('${id(30)}', 1, 'P-PENDIENTE', '${id(10)}', 'pendiente', '${id(2)}', '${id(3)}', NULL,
        'La Estación', '1142345678', 100.75, 90, '2026-10-01 22:05-03', '2026-10-01 22:05-03', NULL),
      ('${id(31)}', 1, 'P-ACEPTADO', '${id(10)}', 'aceptada', '${id(2)}', '${id(3)}', '${id(40)}',
        'La Estación', NULL, 200, 15, '2026-11-21 10:00-03', '2026-12-30 10:00-03', '2026-12-30 10:00-03'),
      ('${id(32)}', 1, 'P-RECHAZADO', '${id(11)}', 'rechazada', '${id(1)}', '${id(3)}', NULL,
        'Cliente de Ana', NULL, 70, 15, '2026-11-20 10:00-03', '2026-12-11 10:00-03', NULL),
      ('${id(33)}', 1, 'P-CREADOR', NULL, 'pendiente', NULL, '${id(1)}', NULL,
        'Prospecto de Bruno', '1123456789', 50, 20, '2026-11-27 10:00-03', '2026-11-27 10:00-03', NULL),
      ('${id(34)}', 1, 'P-PRIVADO', '${id(12)}', 'pendiente', '${id(2)}', '${id(2)}', NULL,
        'Cliente exclusivo de Bruno', NULL, 25, 20, '2026-11-21 10:00-03', '2026-11-21 10:00-03', NULL),
      ('${id(35)}', 2, 'P-OTRA-EMPRESA', '${id(10)}', 'aceptada', '${id(1)}', '${id(1)}', '${id(41)}',
        'Presupuesto ajeno', NULL, 9999, 15, NOW(), NOW(), '2026-12-02 10:00-03'),
      ('${id(36)}', 1, 'P-DATOS-FALTANTES', NULL, 'aceptada', NULL, '${id(1)}', '${id(44)}',
        'Presupuesto sin fecha', NULL, 900, NULL, NULL, NULL, NULL);
    INSERT INTO sales VALUES
      ('${id(40)}', 1, '${id(10)}', '${id(1)}', 'Ana Ruiz', 'La Estación',
        'V-ENE', 251.35, '2027-01-03', '2026-12-30 10:00-03', 'recibido', 'cargado', NULL),
      ('${id(41)}', 1, '${id(10)}', '${id(1)}', 'Ana Ruiz', 'La Estación',
        'V-INDEPENDIENTE', 500, '2026-12-05', '2026-12-05 10:00-03', 'entregado', 'entregado', NULL),
      ('${id(42)}', 1, '${id(12)}', '${id(2)}', 'Bruno Paz', 'Cliente exclusivo de Bruno',
        'V-ANULADO', 111, '2026-12-06', '2026-12-06 10:00-03', 'anulada', NULL, NULL),
      ('${id(43)}', 2, '${id(10)}', '${id(1)}', 'Ana Ruiz', 'Venta de otra empresa',
        'V-AJENA', 222, '2026-12-06', '2026-12-06 10:00-03', 'entregado', 'entregado', NULL),
      ('${id(44)}', 1, NULL, '${id(1)}', 'Ana Ruiz', 'Presupuesto sin fecha',
        'V-FECHA', 1000, '2026-12-06', NULL, 'entregado', 'entregado', NULL),
      ('${id(45)}', 1, '${id(12)}', '${id(2)}', 'Bruno Paz', 'Cliente exclusivo de Bruno',
        'V-PRIVADA', 333, '2026-12-12', NULL, 'entregado', 'entregado', NULL),
      ('${id(46)}', 1, '${id(12)}', '${id(2)}', 'Bruno Paz', 'Cliente exclusivo de Bruno',
        'V-IMPORTACION-DUPLICADA', 1111, '2026-12-12', NULL, 'entregado', 'entregado', 'archivo duplicado');
    INSERT INTO crm_sales_activities VALUES
      ('${id(50)}', 1, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-18 10:00-03', '2026-12-28'),
      ('${id(51)}', 1, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-19 10:00-03', '2026-12-29'),
      ('${id(52)}', 2, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-20 10:00-03', '2026-12-30'),
      ('${id(53)}', 1, '${id(2)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-21 10:00-03', '2027-01-10');
    INSERT INTO sales_mission_completions VALUES
      ('${id(60)}', 1, '${id(1)}', '${id(10)}', '${id(30)}', 'presupuesto', 'quote-${id(30)}',
        '2026-12-19 00:00-03', '2026-12-20', 'completed'),
      ('${id(61)}', 1, '${id(1)}', '${id(10)}', '${id(30)}', 'presupuesto', 'quote-${id(30)}',
        '2026-12-20 00:00-03', '2026-12-22', 'completed'),
      ('${id(62)}', 2, '${id(1)}', '${id(10)}', '${id(30)}', 'presupuesto', 'quote-${id(30)}',
        '2026-12-21 00:00-03', '2027-01-11', 'completed');
  `);
});

after(async () => db?.close());

function document(result, n) {
  return result.opportunities.find(({ primary }) => primary.documentId === id(n));
}

test("defaults to the whole current month in the business time zone", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-03-01T01:00:00Z") });
  const { normalizeSalesPipelineFilters } = loadPipeline();
  assert.deepEqual(normalizeSalesPipelineFilters({}), { from: "2026-02-01", to: "2026-02-28" });
  assert.deepEqual(normalizeSalesPipelineFilters({}, "2028-02-10"), { from: "2028-02-01", to: "2028-02-29" });
});

test("normalizes invalid, reversed and excessive ranges to the default month", () => {
  const { normalizeSalesPipelineFilters: normalize } = loadPipeline();
  for (const input of [
    { ...december, from: "2026-02-30" },
    { ...december, to: "2026-12-31T01:00:00Z" },
    { from: december.to, to: december.from },
    { from: "2024-01-01", to: "2025-01-01" },
    { from: "0000-01-01", to: "0000-12-31" },
  ]) {
    assert.deepEqual(normalize(input, "2026-12-22"), december);
  }
  const leapYear = { from: "2024-01-01", to: "2024-12-31" };
  assert.deepEqual(normalize(leapYear, "2026-12-22"), leapYear);
  assert.deepEqual(normalize({ stage: "unknown", source: "other", from: [december.from, january.from] }, "2026-12-22"), december);
});

test("scopes sellers in SQL and ignores a restricted seller's URL filter", async () => {
  const { getSalesPipeline } = loadPipeline();
  const scoped = await getSalesPipeline(ana, { ...december, sellerId: bruno.userId });
  assert.equal(scoped.filters.sellerId, undefined);
  assert.deepEqual(scoped.sellers, []);
  assert.ok(document(scoped, 20));
  assert.ok(document(scoped, 30));
  assert.ok(document(scoped, 33));
  assert.equal(document(scoped, 21), undefined);
  assert.equal(document(scoped, 34), undefined);
  assert.equal(document(scoped, 45), undefined);
  const global = await getSalesPipeline({ ...ana, crmGlobal: true }, december);
  assert.ok(document(global, 34));
  assert.ok(document(global, 45));
  assert.ok(global.sellers.some(({ id }) => id === bruno.userId));
  assert.ok(global.sellers.every(({ id: sellerId }) => sellerId !== id(4)));
});

test("prevents cross-tenant signals and follow-ups with a fixed query count", async () => {
  const { getSalesPipeline } = loadPipeline();
  calls.length = 0;
  const result = await getSalesPipeline(ana, december);
  assert.ok(calls.length > 0 && calls.length <= 5);
  assert.ok(calls.every(({ companyId, sql }) => companyId === 1 && /empresa_id/.test(sql)));
  assert.equal(document(result, 24), undefined);
  assert.equal(document(result, 35), undefined);
  assert.equal(document(result, 43), undefined);
  assert.equal(document(result, 20).nextFollowupOn, "2026-12-29");
  assert.equal(document(result, 30).nextFollowupOn, "2026-12-22");
  const queryCount = calls.length;
  await getSalesPipeline(ana, { ...december, query: "sin coincidencias" });
  assert.equal(calls.length, queryCount * 2);
});

test("keeps today's active sources and maps closed dates, owners and document sellers", async () => {
  const { getSalesPipeline } = loadPipeline();
  const result = await getSalesPipeline(admin, december);
  const quote = document(result, 30);
  assert.equal(quote.value, 100.75);
  assert.equal(quote.primary.quoteExpiresOn, "2026-12-30");
  assert.equal(quote.primary.nextFollowupOn, "2026-12-22");
  assert.equal(quote.primary.clientOwnerId, bruno.userId);
  assert.equal(quote.responsibleName, "Bruno Paz");
  const merged = document(result, 33);
  assert.equal(merged.primary.documentSellerId, ana.userId);
  assert.equal(merged.related[0].leadSellerId, bruno.userId);
  assert.equal(merged.responsibleId, bruno.userId);
  assert.equal(document(result, 22).stage, "ganado");
  assert.equal(document(result, 22).primary.closedAt, "2026-12-20");
  assert.equal(document(result, 23), undefined);
  assert.equal(document(result, 32).stage, "perdido");
  assert.equal(document(result, 42), undefined);
  assert.equal(document(result, 46), undefined);
});

test("loads linked counterparts on both sides of a period boundary", async () => {
  const { getSalesPipeline } = loadPipeline();
  const beforeSale = await getSalesPipeline(admin, december);
  assert.equal(beforeSale.metrics.quoteConversion, 0.5);
  assert.equal(document(beforeSale, 31), undefined);
  assert.equal(document(beforeSale, 40), undefined);
  assert.equal(document(beforeSale, 41).primary.relatedQuoteId, null);
  const salePeriod = await getSalesPipeline(admin, january);
  const won = document(salePeriod, 40);
  assert.equal(won.stage, "ganado");
  assert.equal(won.value, 251.35);
  assert.equal(won.primary.closedAt, "2027-01-03");
  assert.equal(won.primary.relatedQuoteId, id(31));
  assert.equal(won.related[0].closedAt, "2026-12-30");
  assert.equal(salePeriod.metrics.wonCount, 1);
  assert.equal(salePeriod.metrics.quoteConversion, null);
});

test("handles missing historical fields and leaves stage age approximate", async () => {
  const { getSalesPipeline } = loadPipeline();
  const result = await getSalesPipeline(admin, december);
  const legacy = document(result, 25);
  assert.equal(legacy.approximateAge, true);
  assert.equal(legacy.ageDays, null);
  assert.equal(legacy.responsibleId, null);
  assert.equal(legacy.primary.phone, "");
  const sale = document(result, 44);
  assert.equal(sale.related[0].quoteStatus, "aceptada");
  assert.equal(sale.related[0].closedAt, null);
  assert.equal(sale.related[0].reliableStageDate, false);
  assert.equal(result.metrics.quoteConversion, 0.5);
});

test("filters by global seller attribution with seller-scoped conversions", async () => {
  const { getSalesPipeline } = loadPipeline();
  const forBruno = await getSalesPipeline(admin, { ...december, sellerId: bruno.userId });
  assert.ok(forBruno.opportunities.length > 0);
  assert.ok(forBruno.opportunities.every(({ responsibleId }) => responsibleId === bruno.userId));
  assert.equal(forBruno.metrics.quoteConversion, 1);
  assert.equal(forBruno.metrics.wonAmount, 833);
  const forAna = await getSalesPipeline(admin, { ...december, sellerId: ana.userId });
  assert.equal(forAna.metrics.quoteConversion, 0);
  assert.equal(forAna.metrics.wonAmount, 1000);
  const januaryForBruno = await getSalesPipeline(admin, { ...january, sellerId: bruno.userId });
  assert.equal(document(januaryForBruno, 40).value, 251.35);
  assert.equal(januaryForBruno.metrics.wonCount, 1);
});

test("filters display by stage, related source and normalized query without changing metrics", async () => {
  const { getSalesPipeline } = loadPipeline();
  const all = await getSalesPipeline(admin, january);
  const filtered = await getSalesPipeline(admin, { ...january, stage: "ganado", source: "quote", query: " ESTACION " });
  assert.deepEqual(filtered.opportunities.map(({ primary }) => primary.documentId), [id(40)]);
  assert.deepEqual(filtered.metrics, all.metrics);
  const noMatch = await getSalesPipeline(admin, { ...january, stage: "perdido", source: "sale", query: "V-ENE" });
  assert.deepEqual(noMatch.opportunities, []);
  assert.deepEqual(noMatch.metrics, all.metrics);
});
