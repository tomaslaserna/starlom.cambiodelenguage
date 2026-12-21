import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import { ToolLoopAgent } from "ai";
import { MockLanguageModelV4 } from "ai/test";

const require = createRequire(import.meta.url);
const db = new PGlite();
const alpha = "00000000-0000-4000-8000-000000000001";
const beta = "00000000-0000-4000-8000-000000000002";
const session = { companyId: 1, role: "administrador", displayName: "Test" };

// Exercise the agent's actual tool registry and SQL with isolated PostgreSQL data.
const modules = {
  "server-only": {},
  "@/lib/db": {
    queryWithCompanyContext: (_id, sql, params) => db.query(sql, params),
    withCompanyReadSnapshot: (_id, read) => read(),
    withCompanyContext: (_id, read) => db.transaction(read),
  },
  "@/lib/auth": { isStaffRole: () => true, normalizeRole: role => role },
  "@/lib/customer-access": { customerAccessIds: async s => s.access ?? null },
  "@/lib/route-auth": {
    requireApiSession: async () => ({ ...session, userId: alpha }),
    sessionAllows: async s => !s.denied,
    sessionCanReadCollections: async s => !s.denied,
  },
  "@/lib/timezone": { localDateIso: () => "2026-12-21" },
  "@/lib/supervisor-lab/availability": { assertSupervisorAiConfigured: () => {} },
  "@/lib/month-range": await import("../src/lib/month-range.ts"),
  "@/lib/supervisor-lab/customer-orders": await import("../src/lib/supervisor-lab/customer-orders.ts"),
  "@/lib/supervisor-lab/dot-data": { createAdminDataTools: () => ({}) },
  "@/lib/supervisor-lab/action-tools": { createSupervisorActionTools: () => ({}) },
  "@/lib/supervisor-lab/landing-summary": {},
  "@/lib/supervisor-lab/cleaning-knowledge": {},
  "@/lib/supervisor-lab/company-manual": {},
  "@/lib/supervisor-lab/system-guide": {},
  "@/lib/vendor-commissions": {}, "@/lib/api-response": {}, "@/lib/crm": {},
  "@/lib/stock-balance-sql": {}, "@/lib/request-body": {},
};
function load(name) {
  if (name in modules) return modules[name];
  if (!name.startsWith("@/")) return require(name);
  const source = readFileSync(new URL("../src/" + name.slice(2) + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } });
  const exports = modules[name] = {};
  Function("require", "exports", outputText)(load, exports);
  return exports;
}
function tools(overrides = {}) {
  const { createStarlimSupervisorAgent } = load("@/lib/supervisor-lab/agent");
  return createStarlimSupervisorAgent({ ...session, ...overrides }, { mode: "administrative" }).tools;
}
async function run(tool, input) {
  assert.ok(tool, "El agente no dispone de la lectura especializada");
  return tool.execute(tool.inputSchema.parse(input), {});
}
before(async () => {
  await db.exec(`
    CREATE TABLE supervisor_chat_messages(
      id serial, empresa_id int, user_id uuid, message_id text, role text, message jsonb,
      sequence_index int, model text, updated_at timestamp default now(),
      expires_at timestamp default now()+interval '48 hours', unique(empresa_id,user_id,message_id));
    CREATE TABLE clients (id uuid, empresa_id int, display_name text, price_list_name text,
      receipt_type text, seller_name text, assigned_seller text, tax_id text, legal_name text,
      payment_term_days int, notes text);
    INSERT INTO clients (id,empresa_id,display_name,price_list_name,receipt_type) VALUES
      ('${alpha}',1,'CAFE NORTE','Lista 2','factura_a'), ('${beta}',1,'CAFE SUR','Bloqueada','remito'),
      (gen_random_uuid(),2,'CAFE NORTE','Lista 2','remito');
    CREATE TABLE sales(id uuid, empresa_id int, client_id uuid, sale_date date, created_at timestamp,
      source_payment_term_days int, payment_condition text, order_status text, status text, source_sheet text);
    INSERT INTO sales VALUES
      ('${alpha}',1,'${alpha}','2026-12-01',now(),5,null,'entregado'),
      ('${beta}',1,'${alpha}','2026-12-15',now(),17,null,'entregado');
    CREATE TABLE current_account_movements (id serial, empresa_id int, client_id uuid,
      entity_type text default 'cliente', entity_name text, movement_date date, sale_id uuid, debit numeric, credit numeric);
    INSERT INTO current_account_movements(empresa_id,client_id,movement_date,sale_id,debit,credit) VALUES
      (1,'${alpha}','2026-12-01','${alpha}',120.25,0),
      (1,'${alpha}','2026-12-15','${beta}',80,0),
      (1,'${alpha}','2026-12-20','${beta}',0,70),
      (1,'${beta}','2026-12-21',null,60,0),
      (1,'${beta}','2026-12-31',null,90,0),
      (1,'${beta}','2026-12-21',null,0,25),
      (2,'${alpha}','2026-12-15',null,999,0);
    CREATE TABLE products(id uuid default gen_random_uuid(),empresa_id int,sku text,name text,
      category_code text,category text,cost numeric,presentation_units int,unit text,active boolean default true);
    INSERT INTO products(empresa_id,sku,name,category_code,cost,presentation_units) VALUES
      (1,'D1','DESENGRASANTE  X 5 LTS','LIM',100,6),
      (1,'B1','BOLSA (60x90) BLANCA X10','LIM',55,1),
      (1,'B2','BOLSA (60x90) NEGRA X10','LIM',66,1),
      (1,'R1','BOBINA INDUSTRIAL X2 UN.','LIM',50,1),
      (1,'T1','TOALLA EN ROLLO','LIM',20,1),
      (1,'F1','JABON 0,5 LTS','LIM',90,1),
      (1,'B3','BOLSA 160x90','LIM',22,1),
      (1,'S1','SIN MARGEN','OTR',91,1),
      (1,'Z1','SIN PRECIO','OTR',20,1),
      (2,'D1','DESENGRASANTE X 5 LTS','LIM',123,1);
    UPDATE products SET active=false WHERE sku='Z1';
    CREATE TABLE listas_precio (id int,empresa_id int,nombre text,activa int,blocked_until date,orden int);
    INSERT INTO listas_precio VALUES (1,1,'L1 - suave',1,null,1),(2,1,'L2 - ANCLA',1,null,2),
      (3,1,'Bloqueada',1,CURRENT_DATE + 1,3);
    CREATE TABLE margenes_listas (empresa_id int,lista_id int,codigo text,multiplicador numeric);
    INSERT INTO margenes_listas VALUES (1,1,'LIM',1.1),(1,2,'LIM',1.5),(2,2,'LIM',9);
    CREATE TABLE margenes (empresa_id int,codigo text,precio_2 numeric);
  `);
});
after(async () => db.close());

const due = { through: "2026-12-31" };
const line = (product, quantity = 1, unit = "unidad") => ({ product, quantity, unit });
const quote = { search: "Café Norte", items: [line("Desengrasante X 5 LTS", 7), line("R1", 2, "pack")] };

test("antes de enero respeta imputaciones explícitas, FIFO, fecha inclusiva y saldos netos", async () => {
  const result = await run(tools().getReceivables, due);
  assert.equal(result.total, 245.25);
  assert.equal(result.overdue, 120.25);
  assert.equal(result.dueToday, 35);
  assert.equal(result.upcoming, 90);
  assert.deepEqual(result.customers.map(c => [c.name, c.earliestDue, c.amount]), [
    ["CAFE NORTE", "2026-12-06", 120.25], ["CAFE SUR", "2026-12-21", 125],
  ]);
  assert.equal((await run(tools().getReceivables, { through: "2027-01-01" })).total, 255.25);
  assert.equal((await run(tools({ access: [beta] }).getReceivables, due)).total, 125);
  assert.equal((await run(tools({ access: [] }).getReceivables, due)).total, 0);
});

test("precios vigentes del cliente, mejora por bloque y pack ya envasado, con IVA del comprobante", async () => {
  const result = await run(tools().getCustomerOrderPrices, quote);
  assert.equal(result.priceList, "L2 - ANCLA");
  assert.deepEqual(result.lines.map(l => [l.quantity, l.unitPrice, l.subtotal]), [[7, 115.71, 810], [2, 75, 150]]);
  assert.equal(result.subtotal, 960);
  assert.equal(result.vat, 201.6);
  assert.equal(result.total, 1161.6);
  assert.doesNotMatch(JSON.stringify(result), /cost|margin|multiplicador|L1 - suave/i);
});

test("sin sustituciones de medidas, sin precios ficticios ni total cerrado para un pedido parcial", async () => {
  const result = await run(tools().getCustomerOrderPrices, {
    search: "CAFE NORTE", items: [line("D1", 2, "pack"), line("bolsa 60 x 90"), line("bolsa 110x90"), line("Z1")],
  });
  assert.equal(result.lines[0].quantity, 12);
  assert.equal(result.lines[0].subtotal, 1320);
  assert.equal(result.lines[1].options.length, 2);
  for (const item of result.lines.slice(1)) assert.equal(item.subtotal, undefined);
  assert.equal(result.subtotal, 1320);
  assert.equal(result.total, null);
});

test("cartera vacía, permisos, homónimos, lista bloqueada y entradas inválidas", async () => {
  for (const args of [{ access: [] }, { access: [beta] }, { denied: true }]) {
    const result = await run(tools(args).getCustomerOrderPrices, quote);
    assert.doesNotMatch(JSON.stringify(result), /CAFE NORTE|priceList|unitPrice|subtotal/);
  }
  assert.equal((await run(tools({ denied: true }).getReceivables, due)).total, undefined);
  for (const search of ["CAFE", "CAFE SUR"]) {
    const result = await run(tools().getCustomerOrderPrices, { ...quote, search });
    assert.ok(result.clarification);
    assert.equal(result.total, undefined);
  }
  assert.equal(tools().getReceivables.inputSchema.safeParse({ through: "2026-02-30" }).success, false);
  for (const quantity of [-1, 0, 1.5]) {
    assert.equal(tools().getCustomerOrderPrices.inputSchema.safeParse({ ...quote, items: [line("D1", quantity)] }).success, false);
  }
});

test("no confunde litros, medidas o packs sin equivalencia y no inventa un precio sin margen", async () => {
  const result = await run(tools().getCustomerOrderPrices, { search: quote.search,
    items: [line("Jabón 5 LTS"), line("BOLSA 60×90"), line("T1", 2, "pack"), line("S1")] });
  assert.deepEqual(result.lines[0].options, []);
  assert.equal(result.lines[1].options.length, 2);
  assert.equal(result.lines[2].pricePerErpUnit, 30);
  assert.equal(result.lines[3].unitPrice, undefined);
  assert.equal(result.total, null);
  assert.ok(result.lines.every(item => item.subtotal === undefined));
});

test("los totales cubren todas las páginas y omiten cuentas saldadas o a favor", async () => {
  await db.exec(`
    INSERT INTO current_account_movements(empresa_id,client_id,entity_name,movement_date,debit,credit)
    SELECT 1,gen_random_uuid(),'Cliente ' || i,'2027-03-01',i,0 FROM generate_series(1,16) i;
    INSERT INTO current_account_movements(empresa_id,client_id,movement_date,debit,credit) VALUES
      (1,gen_random_uuid(),'2027-03-01',55,55), (1,gen_random_uuid(),'2027-03-01',20,30);
  `);
  const range = { from: "2027-03-01", through: "2027-03-01" };
  const first = await run(tools().getReceivables, range);
  const last = await run(tools().getReceivables, { ...range, offset: first.nextOffset });
  assert.equal(first.customerCount, 16);
  assert.equal(first.total, 136);
  assert.equal(last.total, 136);
  assert.equal(last.nextOffset, null);
  assert.equal(last.customers.length, 1);
  assert.equal(new Set([...first.customers, ...last.customers].map(c => c.name)).size, 16);
});

test("el historial conserva el final de una respuesta larga al recargar y al repreguntar", async t => {
  const long = "Saldo pendiente de cobro. ".repeat(155) + "Último vencimiento 31/12";
  const model = new MockLanguageModelV4({ doStream: [long, "Sí."].map(text => ({
    stream: ReadableStream.from([
      { type: "stream-start", warnings: [] }, { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text }, { type: "text-end", id: "t" },
      { type: "finish", finishReason: { unified: "stop", raw: "stop" },
        usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } } },
    ]),
  })) });
  t.mock.method(load("@/lib/supervisor-lab/agent"), "createStarlimSupervisorAgent", () => new ToolLoopAgent({ model }));
  const { POST } = load("@/app/api/supervisor-lab/chat/route");
  const { getSupervisorChatMemory } = load("@/lib/supervisor-lab/chat-memory");
  const { compactSupervisorMessages } = load("@/lib/supervisor-lab/message-compact");
  let history = [];
  for (const text of ["¿Qué cobro?", "¿Hay más?"]) {
    const current = { id: text, role: "user", parts: [{ type: "text", text }] };
    const messages = compactSupervisorMessages([...history, current]);
    if (history.length) assert.ok(messages[1].parts[0].text.length <= 2500);
    const response = await POST(new Request("http://localhost/api/supervisor-lab/chat", {
      method: "POST", body: JSON.stringify({ messages }),
    }));
    assert.equal(response.status, 200);
    await response.text();
    history = await getSupervisorChatMemory({ companyId: 1, userId: alpha });
    assert.equal(history[1].parts[0].text.length, long.length);
    assert.ok(history[1].parts[0].text.endsWith("Último vencimiento 31/12"));
  }
  assert.deepEqual(history.map(message => message.role), ["user", "assistant", "user", "assistant"]);
});
