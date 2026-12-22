import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ana = { companyId: 1, userId: id(1), username: "ana", displayName: "Ana Ruiz", role: "vendedor", salesRead: true };
const bruno = { companyId: 1, userId: id(2), username: "bruno", displayName: "Bruno Paz", role: "vendedor" };
const admin = { ...ana, userId: id(3), username: "admin", displayName: "Administrador", role: "administrador" };
const december = { from: "2026-12-01", to: "2026-12-31" };
const january = { from: "2027-01-01", to: "2027-01-31" };
const calls = [];
let db;

function loadPipeline(entry = "sales-pipeline", actionSession = ana) {
  const modules = new Map();
  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }
  const sessionAllows = async (session, permissions) => permissions.some(({ resource, action }) => {
    if (resource === "ventas") return Boolean(session.salesRead);
    if (resource === "crm") return session.crmRead !== false;
    if (resource === "presupuestos" && action === "cancelar") return Boolean(session.quoteCancel);
    return Boolean(session.crmGlobal);
  });
  async function requireSessionPermission(session, permissions) {
    if (!(await sessionAllows(session, permissions))) throw new ApiError(403, "Sin permiso");
    return session;
  }
  const mocks = {
    "db": {
      queryWithCompanyContext(companyId, sql, params, options) {
        calls.push({ companyId, sql, params, options });
        return db.query(sql, params);
      },
      withCompanyContext: async (_companyId, callback) => db.transaction(callback),
    },
    "api-response": { ApiError },
    "next/cache": { revalidatePath() {} },
    "next/headers": { cookies: async () => ({ set() {} }) },
    "auth": { normalizeRole: (role) => role },
    "route-auth": {
      CUSTOMERS_ALL_READ_PERMISSION: { resource: "clientes", action: "ver_todos" },
      isFullAccessRole: (role) => ["administrador", "jefe"].includes(role),
      CRM_READ_PERMISSION: { resource: "crm", action: "ver" },
      QUOTES_CANCEL_PERMISSION: { resource: "presupuestos", action: "cancelar" },
      SALES_READ_PERMISSION: { resource: "ventas", action: "ver" },
      requireApiSession: (permissions) => requireSessionPermission(actionSession, permissions),
      requireSessionPermission,
      sessionAllows,
      sessionCanUseCrm: async (session) => session.crmRead !== false,
    },
    // These imports aren't involved in the read or quote rejection paths.
    "catalog-management": { createCustomerWithClient: async () => ({ id: id(11) }) },
    "prospect-base": {},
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
    const path = name.startsWith("app/") ? name : `lib/${name}`;
    const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const compiled = { exports: {} };
    modules.set(name, compiled);
    Function("require", "module", "exports", outputText)(load, compiled, compiled.exports);
    return compiled.exports;
  }

  return load(entry);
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
      id uuid DEFAULT gen_random_uuid(), empresa_id bigint, seller_id uuid, customer_id uuid, lead_id uuid,
      activity_type text, outcome text, occurred_at timestamptz DEFAULT NOW(), next_followup date,
      source_bucket text, notes text
    );
    CREATE TABLE audit_log (
      actor_id uuid, empresa_id bigint, action text, entity_table text, entity_id text,
      old_data jsonb, new_data jsonb, created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE sales_mission_completions (
      id uuid, empresa_id bigint, seller_id uuid, customer_id uuid, entity_id uuid, mission_kind text,
      mission_key text, completed_at timestamptz DEFAULT NOW(), next_followup_on date, resolution text, notes text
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
    INSERT INTO crm_sales_activities
      (id, empresa_id, seller_id, customer_id, lead_id, activity_type, outcome, occurred_at, next_followup)
    VALUES
      ('${id(50)}', 1, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-18 10:00-03', '2026-12-28'),
      ('${id(51)}', 1, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-19 10:00-03', '2026-12-29'),
      ('${id(52)}', 2, '${id(1)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-20 10:00-03', '2026-12-30'),
      ('${id(53)}', 1, '${id(2)}', NULL, '${id(20)}', 'seguimiento', 'contactado',
        '2026-12-21 10:00-03', '2027-01-10');
    ALTER TABLE crm_leads ADD COLUMN locality text;
    ALTER TABLE crm_leads ADD COLUMN source text;
    ALTER TABLE crm_leads ADD COLUMN notes text;
    ALTER TABLE crm_leads ADD COLUMN business_segment text;
    INSERT INTO sales_mission_completions
      (id, empresa_id, seller_id, customer_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
      VALUES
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
  assert.deepEqual(
    beforeSale.conversionDetails.quote.map(({ primary, stage }) => [primary.documentId, stage]).sort(),
    [[id(31), "ganado"], [id(32), "perdido"]],
  );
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
  assert.deepEqual(salePeriod.conversionDetails.quote, []);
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
  assert.deepEqual(forBruno.conversionDetails.quote.map(({ primary }) => primary.documentId), [id(31)]);
  assert.equal(forBruno.metrics.wonAmount, 833);
  const forAna = await getSalesPipeline(admin, { ...december, sellerId: ana.userId });
  assert.equal(forAna.metrics.quoteConversion, 0);
  assert.deepEqual(forAna.conversionDetails.quote.map(({ primary }) => primary.documentId), [id(32)]);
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

test("CRM access and the seller portfolio do not grant permission to read sale records", async () => {
  const { getSalesPipeline } = loadPipeline();
  for (const session of [{ ...ana, salesRead: false }, { ...ana, crmGlobal: true, salesRead: false }]) {
    const result = await getSalesPipeline(session, december);
    assert.ok(document(result, 30));
    assert.ok(result.opportunities.every(({ primary, related }) =>
      [primary, ...related].every(({ source, relatedQuoteId }) => source !== "sale" && relatedQuoteId === null)));
    assert.equal(document(result, 31).value, 200);
    assert.equal((await getSalesPipeline(session, { ...december, source: "sale" })).opportunities.length, 0);
  }
  assert.equal(document(await getSalesPipeline(admin, december), 41).primary.documentNumber, "V-INDEPENDIENTE");
  await assert.rejects(getSalesPipeline({ ...admin, crmRead: false }, december), { status: 403 });
});

test("authorized documents do not expose or search private directory contact details", async () => {
  const { getSalesPipeline } = loadPipeline();
  await db.exec(`
    UPDATE clients SET email = 'directorio-privado@example.test', phone = '1122223333' WHERE id = '${id(12)}';
    INSERT INTO quotes VALUES
      ('${id(70)}', 1, 'P-AUTORIZADO', '${id(12)}', 'pendiente', '${id(2)}', '${id(1)}', NULL,
        'Copia del presupuesto', '1133344444', 75, 10, '2026-12-01 10:00-03', '2026-12-01 10:00-03', NULL);
    INSERT INTO crm_leads VALUES
      ('${id(71)}', 1, 'Ana', 'Prospecto que cambió de cartera', '1133355555', NULL, 'convertido', NULL, '${id(12)}',
        '2026-10-01 10:00-03', '2026-12-15 00:15-03');
  `);
  try {
    const scoped = await getSalesPipeline(ana, december);
    assert.equal(document(scoped, 70).primary.email, "");
    assert.equal(document(scoped, 70).primary.phone, "1133344444");
    assert.equal(document(scoped, 71).primary.email, "");
    assert.equal(document(scoped, 71).responsibleId, bruno.userId);
    const searched = await getSalesPipeline(ana, { ...december, query: "directorio-privado@example.test" });
    assert.deepEqual(searched.opportunities, []);
    assert.equal(document(await getSalesPipeline(admin, december), 70).primary.email, "directorio-privado@example.test");
  } finally {
    await db.exec(`
      DELETE FROM quotes WHERE id = '${id(70)}';
      DELETE FROM crm_leads WHERE id = '${id(71)}';
      UPDATE clients SET email = NULL, phone = NULL WHERE id = '${id(12)}';
    `);
  }
});

test("historical quote rejection closes at the first dismissal day for all authorized viewers", async () => {
  const { getSalesPipeline } = loadPipeline();
  await db.exec(`
    INSERT INTO quotes VALUES
      ('${id(72)}', 1, 'P-DESCARTADO', '${id(10)}', 'pendiente', '${id(2)}', '${id(1)}', NULL,
        'La Estación', NULL, 275, 20, '2026-12-10 10:00-03', '2026-12-10 10:00-03', NULL);
    INSERT INTO sales_mission_completions
      (id, empresa_id, seller_id, customer_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
      VALUES
      ('${id(73)}', 2, '${id(2)}', '${id(10)}', '${id(72)}', 'presupuesto', 'quote-${id(72)}',
        '2026-11-20 00:00-03', '2026-11-20', 'service_rejected'),
      ('${id(74)}', 1, '${id(2)}', '${id(10)}', '${id(72)}', 'presupuesto', 'quote-${id(72)}',
        '2027-01-01 02:00Z', '2026-12-31', 'service_rejected'),
      ('${id(75)}', 1, '${id(1)}', '${id(10)}', '${id(72)}', 'presupuesto', 'quote-${id(72)}',
        '2027-01-03 00:00-03', '2027-01-03', 'service_rejected');
  `);
  try {
    const result = await getSalesPipeline(ana, december);
    const lost = document(result, 72);
    assert.equal(lost.stage, "perdido");
    assert.equal(lost.primary.closedAt, "2026-12-31");
    assert.equal(lost.primary.quoteStatus, "rechazada");
    assert.equal(lost.approximateAge, false);
    assert.equal(result.metrics.lostAmount, 345);
    assert.equal(document(await getSalesPipeline(admin, january), 72), undefined);
    assert.ok(!(await getSalesPipeline(admin, january)).opportunities.some(({ related }) =>
      related.some(({ documentId }) => documentId === id(72))));
  } finally {
    await db.exec(`
      DELETE FROM sales_mission_completions WHERE entity_id = '${id(72)}';
      DELETE FROM quotes WHERE id = '${id(72)}';
    `);
  }
});

test("dismissing a quote updates its commercial status and writes an auditable rejection atomically", async () => {
  const { dismissQuoteRecontact } = loadPipeline("sales-missions");
  await db.exec(`
    INSERT INTO quotes VALUES
      ('${id(76)}', 1, 'P-PARA-RECHAZAR', NULL, 'pendiente', '${id(1)}', '${id(1)}', NULL,
        'Prospecto a cerrar', NULL, 50, 10, NOW(), NOW(), NULL);
  `);
  const input = { quoteId: id(76), missionKey: `quote-${id(76)}` };
  try {
    await db.exec(`ALTER TABLE sales_mission_completions
      ADD CONSTRAINT reject_audit_fixture CHECK (entity_id <> '${id(76)}')`);
    await assert.rejects(dismissQuoteRecontact(ana, input), { code: "23514" });
    const afterFailure = await db.query("SELECT status FROM quotes WHERE id = $1", [id(76)]);
    assert.deepEqual(afterFailure.rows, [{ status: "pendiente" }]);
    await db.exec("ALTER TABLE sales_mission_completions DROP CONSTRAINT reject_audit_fixture");
    await dismissQuoteRecontact(ana, input);
    const document = await db.query("SELECT status FROM quotes WHERE id = $1", [id(76)]);
    assert.deepEqual(document.rows, [{ status: "rechazada" }]);
    await assert.rejects(dismissQuoteRecontact(ana, input), { status: 404 });
    const activity = await db.query("SELECT resolution FROM sales_mission_completions WHERE empresa_id = 1 AND entity_id = $1", [id(76)]);
    assert.deepEqual(activity.rows, [{ resolution: "service_rejected" }]);
  } finally {
    await db.exec(`
      ALTER TABLE sales_mission_completions DROP CONSTRAINT IF EXISTS reject_audit_fixture;
      DELETE FROM sales_mission_completions WHERE entity_id = '${id(76)}';
      DELETE FROM quotes WHERE id = '${id(76)}';
    `);
  }
});

test("seller filtering keeps the same ambiguous identity groups, stage counts and values", async () => {
  const { getSalesPipeline } = loadPipeline();
  await db.exec(`
    INSERT INTO clients VALUES
      ('${id(77)}', 1, 'Primer cliente con teléfono compartido', NULL, '1133377777', NULL,
        'Ana Ruiz', '${id(1)}', '${id(1)}', 'Ana Ruiz'),
      ('${id(78)}', 1, 'Segundo cliente con teléfono compartido', NULL, '1133377777', NULL,
        'Bruno Paz', '${id(2)}', '${id(2)}', 'Bruno Paz');
    INSERT INTO quotes VALUES
      ('${id(79)}', 1, 'P-PRIMER-CLIENTE', '${id(77)}', 'pendiente', '${id(1)}', '${id(1)}', NULL,
        'Primer cliente con teléfono compartido', NULL, 75, 10, '2026-12-01 10:00-03', '2026-12-01 10:00-03', NULL),
      ('${id(80)}', 1, 'P-SEGUNDO-CLIENTE', '${id(78)}', 'pendiente', '${id(2)}', '${id(2)}', NULL,
        'Segundo cliente con teléfono compartido', NULL, 50, 10, '2026-12-01 10:00-03', '2026-12-01 10:00-03', NULL);
    INSERT INTO crm_leads VALUES
      ('${id(81)}', 1, 'Ana', 'Prospecto sin cliente inequívoco', '1133377777', NULL, 'nuevo', NULL, NULL,
        '2026-10-01 10:00-03', '2026-10-01 10:00-03');
  `);
  try {
    const all = await getSalesPipeline(admin, december);
    assert.ok(document(all, 81));
    const expected = all.opportunities.filter(({ responsibleId }) => responsibleId === ana.userId);
    const selected = await getSalesPipeline(admin, { ...december, sellerId: ana.userId });
    assert.ok(document(selected, 81));
    assert.deepEqual(selected.opportunities, expected);
    assert.equal(selected.metrics.openCount, expected.filter(({ stage }) => !["ganado", "perdido"].includes(stage)).length);
    assert.equal(selected.metrics.openAmount, 75);
  } finally {
    await db.exec(`
      DELETE FROM quotes WHERE id IN ('${id(79)}', '${id(80)}');
      DELETE FROM clients WHERE id IN ('${id(77)}', '${id(78)}');
      DELETE FROM crm_leads WHERE id = '${id(81)}';
    `);
  }
});

test("maintaining a customer cannot make a seller the historical commercial owner", async () => {
  const { getSalesPipeline } = loadPipeline();
  await db.exec(`
    UPDATE clients SET origin_seller_id = NULL, seller_name = 'Alicia Ex Vendedora',
      assigned_seller_id = '${id(2)}', assigned_seller = 'Bruno Paz' WHERE id = '${id(10)}';
  `);
  try {
    const historical = document(await getSalesPipeline(admin, january), 40);
    assert.equal(historical.responsibleName, "Alicia Ex Vendedora");
    assert.equal(historical.responsibleId, null);
    const selected = await getSalesPipeline(admin, { ...january, sellerId: bruno.userId });
    assert.equal(document(selected, 40), undefined);
    assert.equal(selected.metrics.wonAmount, 0);
    await db.exec(`UPDATE clients SET seller_name = NULL WHERE id = '${id(10)}'`);
    const unowned = document(await getSalesPipeline(admin, january), 40);
    assert.equal(unowned.primary.clientOwnerId, null);
    assert.equal(unowned.primary.clientOwnerName, null);
    assert.equal(unowned.responsibleId, ana.userId);
  } finally {
    await db.exec(`
      UPDATE clients SET origin_seller_id = '${id(2)}', seller_name = 'Bruno Paz',
        assigned_seller_id = '${id(1)}', assigned_seller = 'Ana Ruiz' WHERE id = '${id(10)}';
    `);
  }
});

test("rescheduling an active lead preserves its last recorded commercial date or approximate creation age", async () => {
  const { getSalesPipeline } = loadPipeline();
  await db.exec(`
    UPDATE crm_leads SET created_at = '2026-12-01 10:00-03',
      updated_at = '2026-12-21 10:00-03', next_followup = '2027-01-07' WHERE id = '${id(20)}';
    INSERT INTO crm_leads VALUES
      ('${id(82)}', 1, 'Ana', 'Lead sin historial de contacto', NULL, NULL, 'interesado', '2027-01-08', NULL,
        '2026-12-02 10:00-03', '2026-12-22 10:00-03');
  `);
  try {
    const result = await getSalesPipeline(ana, december);
    assert.equal(document(result, 20).primary.stageChangedAt, "2026-12-19");
    assert.equal(document(result, 20).nextFollowupOn, "2027-01-07");
    const legacy = document(result, 82);
    assert.equal(legacy.primary.stageChangedAt, null);
    assert.equal(legacy.approximateAge, true);
    assert.equal(legacy.nextFollowupOn, "2027-01-08");
  } finally {
    await db.exec(`
      DELETE FROM crm_leads WHERE id = '${id(82)}';
      UPDATE crm_leads SET created_at = NULL, updated_at = NULL, next_followup = NULL WHERE id = '${id(20)}';
    `);
  }
});

test("a later reminder keeps an audited lead loss in its original Buenos Aires reporting month", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-15T15:00:00Z") });
  const { discardPipelineLead, getSalesPipeline } = loadPipeline();
  const { scheduleLeadReminder } = loadPipeline("leads");
  await db.query(`INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, created_at, updated_at)
    VALUES ($1, 1, 'Bruno', 'Prospecto con cierre auditado', 'contactado', '2026-12-07', '2026-12-12')`, [id(83)]);
  try {
    await discardPipelineLead(bruno, { leadId: id(83), reason: "Cerró el local" });
    await db.query("UPDATE crm_sales_activities SET occurred_at = '2027-01-01 02:58Z' WHERE lead_id = $1", [id(83)]);
    // Exercise the historical activity-only fallback even after stage auditing was introduced.
    await db.query("DELETE FROM audit_log WHERE entity_id = $1", [id(83)]);
    await db.query("UPDATE crm_leads SET assigned_seller = 'Ana' WHERE id = $1", [id(83)]);
    await scheduleLeadReminder(ana, id(83), "2027-01-10", "Revisar datos de contacto");
    await db.query("UPDATE crm_leads SET updated_at = '2027-01-02 12:00Z' WHERE id = $1", [id(83)]);
    await db.query(`INSERT INTO crm_sales_activities
      (empresa_id, seller_id, lead_id, activity_type, outcome, source_bucket, notes, occurred_at, next_followup)
      VALUES (1, $1, $2, 'seguimiento', 'no_interesado', 'lead', 'Contacto previo', '2027-01-02 12:00Z', '2027-01-10'),
             (2, $1, $2, 'seguimiento', 'no_interesado', 'lead', 'Actividad ajena', '2027-01-03 12:00Z', NULL),
             (2, $1, $2, 'seguimiento', 'interesado', 'lead', 'Contacto ajeno', '2027-01-03 12:00Z', '2027-01-10')`,
    [ana.userId, id(83)]);

    const originalPeriod = await getSalesPipeline(ana, december);
    const lost = document(originalPeriod, 83);
    assert.equal(lost?.stage, "perdido");
    assert.equal(lost.primary.closedAt, "2026-12-31");
    assert.equal(lost.primary.stageChangedAt, "2026-12-31");
    assert.equal(lost.approximateAge, false);
    assert.equal(lost.ageDays, 15);
    assert.equal(originalPeriod.metrics.leadConversion, 0.5);
    const laterPeriod = await getSalesPipeline(ana, january);
    assert.equal(document(laterPeriod, 83), undefined);
    assert.equal(laterPeriod.metrics.leadConversion, null);

    const historicalPeriod = await getSalesPipeline(ana, { from: "2026-11-01", to: "2026-11-30" });
    const legacy = document(historicalPeriod, 23);
    assert.equal(legacy?.primary.closedAt, "2026-11-30");
    assert.equal(legacy.approximateAge, true);
  } finally {
    await db.query("DELETE FROM crm_sales_activities WHERE lead_id = $1", [id(83)]);
    await db.query("DELETE FROM crm_leads WHERE id = $1", [id(83)]);
  }
});

test("a legacy CRM discard after reopening does not inherit the previous loss activity", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-15T15:00:00Z") });
  const { discardPipelineLead, getSalesPipeline } = loadPipeline();
  const { discardLead, moveLeadStage } = loadPipeline("leads");
  await db.query(`INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, created_at, updated_at)
    VALUES ($1, 1, 'Ana', 'Prospecto reabierto', 'contactado', '2026-12-07', '2026-12-12')`, [id(84)]);
  try {
    await discardPipelineLead(ana, { leadId: id(84), reason: "Primera pérdida" });
    await db.query("UPDATE crm_sales_activities SET occurred_at = '2027-01-01 02:58Z' WHERE lead_id = $1", [id(84)]);
    await moveLeadStage(ana, id(84), "interesado");
    await db.query("UPDATE audit_log SET created_at = '2027-01-01 13:00Z' WHERE empresa_id = 1 AND entity_id = $1 AND new_data->>'stage' = 'interesado'", [id(84)]);
    await discardLead(ana, id(84));
    // A historical database retained the reopening, but had no audit on entry to discard.
    await db.query("DELETE FROM audit_log WHERE entity_id = $1 AND new_data->>'stage' = 'descartado'", [id(84)]);
    await db.query("UPDATE crm_leads SET updated_at = '2027-01-02 12:00Z' WHERE id = $1", [id(84)]);

    const before = await getSalesPipeline(ana, december);
    assert.equal(document(before, 84), undefined);
    assert.equal(before.metrics.leadConversion, 1);
    const current = await getSalesPipeline(ana, january);
    const lost = document(current, 84);
    assert.equal(lost?.stage, "perdido");
    assert.equal(lost.primary.closedAt, "2027-01-02");
    assert.equal(lost.approximateAge, true);
    assert.equal(lost.ageDays, 13);
    assert.equal(current.metrics.leadConversion, 0);

    const { rows: activities } = await db.query("SELECT notes FROM crm_sales_activities WHERE lead_id = $1", [id(84)]);
    assert.deepEqual(activities, [{ notes: "Primera pérdida" }]);
  } finally {
    await db.query("DELETE FROM audit_log WHERE entity_id = $1", [id(84)]);
    await db.query("DELETE FROM crm_sales_activities WHERE lead_id = $1", [id(84)]);
    await db.query("DELETE FROM crm_leads WHERE id = $1", [id(84)]);
  }
});

for (const [outcome, leadNumber] of [["interesado", 85], ["pedido_probable", 86]]) {
  test(`a historical ${outcome} contact invalidates the prior cycle's loss activity`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-15T15:00:00Z") });
    const { discardPipelineLead, getSalesPipeline } = loadPipeline();
    const { discardLead, recordLeadContact } = loadPipeline("leads");
    const leadId = id(leadNumber);
    await db.query(`INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, created_at, updated_at)
      VALUES ($1, 1, 'Ana', 'Prospecto con contacto histórico', 'contactado', '2026-12-07', '2026-12-12')`, [leadId]);
    try {
      await discardPipelineLead(ana, { leadId, reason: "Primera pérdida" });
      await db.query("UPDATE crm_sales_activities SET occurred_at = '2027-01-01 02:58Z' WHERE lead_id = $1", [leadId]);
      await recordLeadContact(ana, leadId, "2027-01-08", "Retomó la negociación", outcome);
      const { rows: reopened } = await db.query("SELECT stage FROM crm_leads WHERE id = $1", [leadId]);
      assert.deepEqual(reopened, [{ stage: "interesado" }]);
      await db.query("UPDATE crm_sales_activities SET occurred_at = '2027-01-01 13:00Z' WHERE lead_id = $1 AND outcome = $2",
        [leadId, outcome]);
      // Before stage changes were audited, CRM persisted only the contact activity.
      await db.query("DELETE FROM audit_log WHERE empresa_id = 1 AND entity_id = $1", [leadId]);
      await discardLead(ana, leadId);
      await db.query("DELETE FROM audit_log WHERE empresa_id = 1 AND entity_id = $1", [leadId]);
      await db.query("UPDATE crm_leads SET updated_at = '2027-01-02 12:00Z' WHERE id = $1", [leadId]);

      const before = await getSalesPipeline(ana, december);
      assert.equal(document(before, leadNumber), undefined);
      assert.equal(before.metrics.leadConversion, 1);
      const current = await getSalesPipeline(ana, january);
      const lost = document(current, leadNumber);
      assert.equal(lost?.stage, "perdido");
      assert.equal(lost.primary.closedAt, "2027-01-02");
      assert.equal(lost.approximateAge, true);
      assert.equal(current.metrics.leadConversion, 0);
    } finally {
      await db.query("DELETE FROM audit_log WHERE entity_id = $1", [leadId]);
      await db.query("DELETE FROM crm_sales_activities WHERE lead_id = $1", [leadId]);
      await db.query("DELETE FROM crm_leads WHERE id = $1", [leadId]);
    }
  });
}

test("pipeline source links resolve exact historical quotes and globally visible leads with their existing access", async () => {
  const { getSalesPipeline, getSalesPipelineDocument } = loadPipeline();
  const result = await getSalesPipeline(admin, december);
  const rejected = document(result, 32).primary;
  const lead = document(result, 33).related.find(({ documentId }) => documentId === id(21));
  assert.equal(rejected.href, `/crm/oportunidades/quote/${id(32)}`);
  assert.equal(lead.href, `/crm/oportunidades/lead/${id(21)}`);
  const doc = await getSalesPipelineDocument(ana, "quote", id(32));
  assert.equal(doc.stage, "rechazada");
  assert.equal(doc.number, "P-RECHAZADO");
  assert.equal(await getSalesPipelineDocument(ana, "quote", id(34)), null);
  await assert.rejects(getSalesPipelineDocument({ ...admin, crmRead: false }, "quote", id(32)), { status: 403 });
  assert.equal(await getSalesPipelineDocument(ana, "lead", id(21)), null);
  assert.equal(await getSalesPipelineDocument(admin, "lead", id(24)), null);
  const prospect = await getSalesPipelineDocument(admin, "lead", id(21));
  assert.equal(prospect.accountName, "Prospecto de Bruno");
  assert.equal(prospect.phone, "1123456789");
  assert.equal((await getSalesPipelineDocument(admin, "quote", id(31))).stage, "aceptada");
});

test("quote rejection action requires both CRM and quote cancellation permission and retains record scope", async () => {
  await db.exec(`
    INSERT INTO quotes VALUES
      ('${id(83)}', 1, 'P-PERMISOS', NULL, 'pendiente', '${id(1)}', '${id(1)}', NULL,
        'Presupuesto propio', NULL, 75, 10, NOW(), NOW(), NULL),
      ('${id(84)}', 1, 'P-FUERA-CARTERA', NULL, 'pendiente', '${id(2)}', '${id(2)}', NULL,
        'Presupuesto fuera de cartera', NULL, 75, 10, NOW(), NOW(), NULL),
      ('${id(85)}', 2, 'P-OTRA-EMPRESA', NULL, 'pendiente', '${id(1)}', '${id(1)}', NULL,
        'Presupuesto de otra empresa', NULL, 75, 10, NOW(), NOW(), NULL);
  `);
  async function reject(session, quoteId) {
    const { dismissQuoteRecontactAction } = loadPipeline("app/sales-engine/actions", session);
    const form = new FormData();
    form.set("entityId", quoteId);
    form.set("missionKey", `quote-${quoteId}`);
    return dismissQuoteRecontactAction(form);
  }

  try {
    assert.deepEqual(await reject(ana, id(83)), { error: "Sin permiso" });
    assert.deepEqual(await reject({ ...ana, crmRead: false, quoteCancel: true }, id(83)), { error: "Sin permiso" });
    const authorized = { ...ana, quoteCancel: true };
    for (const quoteId of [id(84), id(85)]) {
      assert.deepEqual(await reject(authorized, quoteId), { error: "Presupuesto fuera de tu cartera asignada" });
    }
    const ids = [id(83), id(84), id(85)];
    const quoteStatuses = () => db.query("SELECT status FROM quotes WHERE id = ANY($1::uuid[]) ORDER BY id", [ids]);
    const audit = () => db.query("SELECT resolution FROM sales_mission_completions WHERE entity_id = ANY($1::uuid[])", [ids]);
    assert.deepEqual((await quoteStatuses()).rows, ids.map(() => ({ status: "pendiente" })));
    assert.deepEqual((await audit()).rows, []);

    assert.deepEqual(await reject(authorized, id(83)), {});
    assert.deepEqual((await quoteStatuses()).rows, [{ status: "rechazada" }, { status: "pendiente" }, { status: "pendiente" }]);
    assert.deepEqual((await audit()).rows, [{ resolution: "service_rejected" }]);
  } finally {
    await db.exec(`
      DELETE FROM sales_mission_completions WHERE entity_id IN ('${id(83)}', '${id(84)}', '${id(85)}');
      DELETE FROM quotes WHERE id IN ('${id(83)}', '${id(84)}', '${id(85)}');
    `);
  }
});

test("a direct sale replaces lead 22 only when the viewer can read the sale", async () => {
  const { getSalesPipeline } = loadPipeline();
  const before = await getSalesPipeline(ana, december);
  await db.query(`INSERT INTO sales (id, empresa_id, client_id, seller_id, total_amount, sale_date, status, order_status)
    VALUES ($1, 1, $2, $3, 321, '2026-12-20', 'entregado', 'entregado')`, [id(90), id(11), ana.userId]);
  try {
    const result = await getSalesPipeline(ana, december);
    assert.equal(result.metrics.wonCount, before.metrics.wonCount);
    assert.equal(result.metrics.wonAmount, before.metrics.wonAmount + 321);
    assert.equal(document(result, 90).leadId, id(22));
    assert.equal(document(result, 22), undefined);
    assert.equal(result.metrics.leadConversion, 1);
    assert.equal(result.conversionDetails.lead[0].primary.documentId, id(22));
    const restricted = await getSalesPipeline({ ...ana, salesRead: false }, december);
    assert.equal(document(restricted, 22).value, null);
    assert.equal(document(restricted, 90), undefined);
  } finally {
    await db.query("DELETE FROM sales WHERE id = $1", [id(90)]);
  }
});

test("P-CREADOR stays with Bruno after rejection for both sellers' loss and conversion metrics", async () => {
  const { getSalesPipeline } = loadPipeline();
  const read = (seller) => getSalesPipeline(admin, { ...december, sellerId: seller.userId });
  const before = await read(bruno);
  const creator = await read(ana);
  assert.equal(document(before, 33).leadId, id(21));
  await db.query("UPDATE quotes SET status = 'rechazada', updated_at = '2026-12-22 12:00-03' WHERE id = $1", [id(33)]);
  try {
    const after = await read(bruno);
    assert.equal(document(after, 33)?.responsibleId, bruno.userId);
    assert.equal(document(after, 21).stage, "sin_contactar");
    assert.equal(after.metrics.openCount, before.metrics.openCount);
    assert.equal(after.metrics.openAmount, before.metrics.openAmount - 50);
    assert.equal(after.metrics.lostCount, before.metrics.lostCount + 1);
    assert.equal(after.metrics.lostAmount, before.metrics.lostAmount + 50);
    assert.equal(after.metrics.quoteConversion, 0.5);
    assert.equal(after.conversionDetails.quote.find(({ primary }) => primary.documentId === id(33)).responsibleId, bruno.userId);
    const other = await read(ana);
    assert.deepEqual(other.metrics, creator.metrics);
    assert.deepEqual(other.conversionDetails, creator.conversionDetails);
    assert.equal(document(await getSalesPipeline(ana, december), 33).responsibleId, ana.userId);
  } finally {
    await db.query("UPDATE quotes SET status = 'pendiente', updated_at = created_at WHERE id = $1", [id(33)]);
  }
});

test("old pending quotes need their own resumed follow-up without a subsequent purchase", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
  const { getSalesPipeline } = loadPipeline();
  const before = await getSalesPipeline(admin, december);
  await db.exec(`
    INSERT INTO quotes (id, empresa_id, client_name, client_id, total_amount, status, created_at, validity_days)
    VALUES ('${id(91)}', 1, 'Prospecto legado', NULL, 1000, 'pendiente', '2026-09-01 10:00-03', 9),
           ('${id(92)}', 1, 'Cliente de Ana', '${id(11)}', 500, 'pendiente', '2026-09-01 10:00-03', 9);
    INSERT INTO sales_mission_completions (empresa_id, seller_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
    VALUES (1, '${id(1)}', '${id(11)}', 'cliente', 'client-${id(11)}', '2026-12-20', '2027-01-30', 'completed'),
           (2, '${id(1)}', '${id(91)}', 'presupuesto', 'quote-${id(91)}', '2026-12-20', '2027-01-30', 'completed');
  `);
  try {
    const archived = await getSalesPipeline(admin, december);
    assert.equal(archived.metrics.openAmount, before.metrics.openAmount);
    assert.equal(document(archived, 20).stage, "conversacion");
    assert.equal(document(archived, 92), undefined);
    await db.exec(`INSERT INTO sales_mission_completions (empresa_id, seller_id, customer_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
      VALUES (1, '${id(1)}', NULL, '${id(91)}', 'presupuesto', 'quote-${id(91)}', '2026-12-10', '2026-12-22', 'completed'),
             (1, '${id(1)}', '${id(11)}', '${id(92)}', 'presupuesto', 'quote-${id(92)}', '2026-12-10', '2027-01-03', 'completed')`);
    const resumed = await getSalesPipeline(admin, december);
    assert.equal(resumed.metrics.openAmount, before.metrics.openAmount + 1500);
    assert.equal(document(resumed, 91).leadId, id(20));
    assert.equal(document(resumed, 92).nextFollowupOn, "2027-01-03");
    await db.query(`INSERT INTO sales (id, empresa_id, client_id, seller_id, total_amount, sale_date, created_at, status, order_status)
      VALUES ($1, 1, $2, $3, 321, '2026-12-20', '2026-12-20', 'entregado', 'entregado')`, [id(93), id(11), ana.userId]);
    assert.equal(document(await getSalesPipeline(admin, december), 92), undefined);
  } finally {
    await db.exec(`DELETE FROM sales WHERE id = '${id(93)}';
      DELETE FROM quotes WHERE id IN ('${id(91)}', '${id(92)}');
      DELETE FROM sales_mission_completions WHERE entity_id IN ('${id(91)}', '${id(92)}', '${id(11)}');`);
  }
});

test("a later customer mission cannot postpone quote 30's overdue follow-up", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-23T15:00:00Z") });
  const { getSalesPipeline } = loadPipeline();
  await db.query(`INSERT INTO sales_mission_completions (id, empresa_id, seller_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
    VALUES ($1, 1, $2, $3, 'cliente', $4, '2026-12-21', '2027-01-30', 'completed')`, [id(94), ana.userId, id(10), `client-${id(10)}`]);
  try {
    const quote = document(await getSalesPipeline(ana, december), 30);
    assert.equal(quote.nextFollowupOn, "2026-12-22");
    assert.equal(quote.overdue, true);
  } finally {
    await db.query("DELETE FROM sales_mission_completions WHERE id = $1", [id(94)]);
  }
});

for (const [stage, n] of [["convertido", 95], ["descartado", 96]]) {
  test(`a reminder after the CRM transition to ${stage} cannot move the closure into January`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-10T15:00:00Z") });
    const { getSalesPipeline } = loadPipeline();
    const { convertLeadToClient, discardLead, scheduleLeadReminder } = loadPipeline("leads");
    const key = id(n);
    await db.query(`INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, created_at)
      VALUES ($1, 1, 'Ana', 'Nuevo cierre', 'contactado', '2026-12-01')`, [key]);
    try {
      const close = () => stage === "convertido" ? convertLeadToClient(ana, key, "A") : discardLead(ana, key);
      await close();
      await close();
      const audit = await db.query(`UPDATE audit_log SET created_at = '2027-01-01 02:30Z'
        WHERE empresa_id = 1 AND entity_id = $1 AND action = 'crm.lead.stage_changed'
        RETURNING old_data->>'stage' AS previous, new_data->>'stage' AS current`, [key]);
      await scheduleLeadReminder(ana, key, "2027-01-30", "Revisar");
      await db.query("UPDATE crm_leads SET updated_at = '2027-01-05 12:00Z' WHERE id = $1", [key]);
      const decemberClose = document(await getSalesPipeline(ana, december), n);
      assert.equal(decemberClose?.primary.closedAt, "2026-12-31");
      assert.equal(decemberClose.approximateAge, false);
      assert.equal(decemberClose.ageDays, 10);
      assert.equal(document(await getSalesPipeline(ana, january), n), undefined);
      assert.deepEqual(audit.rows, [{ previous: "contactado", current: stage }]);
    } finally {
      await db.query("DELETE FROM audit_log WHERE entity_id = $1", [key]);
      await db.query("DELETE FROM crm_leads WHERE id = $1", [key]);
    }
  });
}

test("reopening bounds contact age and reminders until a new contact is recorded", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2027-01-10T15:00:00Z") });
  const { discardPipelineLead, getSalesPipeline } = loadPipeline();
  const { moveLeadStage, recordLeadContact } = loadPipeline("leads");
  const key = id(97);
  await db.exec(`INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, created_at)
    VALUES ('${key}', 1, 'Ana', 'Prospecto reabierto', 'contactado', '2026-12-01');
    INSERT INTO crm_sales_activities (empresa_id, seller_id, lead_id, activity_type, outcome, occurred_at, next_followup, source_bucket)
    VALUES (1, '${ana.userId}', '${key}', 'seguimiento', 'contactado', '2026-12-20', '2026-12-29', 'lead');
    INSERT INTO sales_mission_completions (empresa_id, seller_id, entity_id, mission_kind, mission_key, completed_at, next_followup_on, resolution)
    VALUES (1, '${ana.userId}', '${key}', 'lead', 'lead-${key}', '2026-12-21', '2026-12-29', 'completed');`);
  try {
    await discardPipelineLead(ana, { leadId: key, reason: "Pausa" });
    await db.query("UPDATE crm_sales_activities SET occurred_at = '2026-12-22 12:00Z' WHERE lead_id = $1 AND outcome = 'no_interesado'", [key]);
    await moveLeadStage(ana, key, "contactado");
    await db.query(`UPDATE audit_log SET created_at = CASE WHEN new_data->>'stage' = 'descartado' THEN '2026-12-22 12:00Z'::timestamptz
      ELSE '2027-01-05 12:00Z'::timestamptz END WHERE entity_id = $1`, [key]);
    const reopened = document(await getSalesPipeline(ana, january), 97);
    assert.equal(reopened.primary.stageChangedAt, "2027-01-05");
    assert.equal(reopened.approximateAge, false);
    assert.equal(reopened.ageDays, 5);
    assert.equal(reopened.nextFollowupOn, null);
    await recordLeadContact(ana, key, "2027-01-20", "Conversamos", "contactado");
    await db.query("UPDATE crm_sales_activities SET occurred_at = '2027-01-07 12:00Z' WHERE lead_id = $1 AND notes = 'Conversamos'", [key]);
    const contacted = document(await getSalesPipeline(ana, january), 97);
    assert.equal(contacted.primary.stageChangedAt, "2027-01-07");
    assert.equal(contacted.nextFollowupOn, "2027-01-20");
  } finally {
    await db.query("DELETE FROM audit_log WHERE entity_id = $1", [key]);
    await db.query("DELETE FROM sales_mission_completions WHERE entity_id = $1", [key]);
    await db.query("DELETE FROM crm_sales_activities WHERE lead_id = $1", [key]);
    await db.query("DELETE FROM crm_leads WHERE id = $1", [key]);
  }
});

test("a reminder preserves the approximate closing day of legacy converted lead 22 and discard 23", async () => {
  const { getSalesPipeline } = loadPipeline();
  const { scheduleLeadReminder } = loadPipeline("leads");
  for (const [n, date] of [[22, "2026-12-20"], [23, "2026-11-30"]]) {
    const key = id(n);
    const original = await db.query("SELECT updated_at::text FROM crm_leads WHERE id = $1", [key]);
    try {
      await scheduleLeadReminder(ana, key, "2027-01-30", "Revisar datos");
      const result = await getSalesPipeline(ana, { from: date, to: date });
      const legacy = document(result, n);
      assert.equal(legacy?.primary.closedAt, date);
      assert.equal(legacy.approximateAge, true);
      assert.deepEqual((await db.query("SELECT action FROM audit_log WHERE entity_id = $1", [key])).rows, []);
    } finally {
      await db.query("UPDATE crm_leads SET updated_at = $2, next_followup = NULL, notes = NULL WHERE id = $1",
        [key, original.rows[0].updated_at]);
    }
  }
});
