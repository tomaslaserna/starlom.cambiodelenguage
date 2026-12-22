import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";

const id = (n) => `20000000-0000-4000-8abc-${String(n).padStart(12, "0")}`;
const ana = { companyId: 1, userId: id(1), role: "vendedor", username: "ana", displayName: "Ana Ruiz" };
const bruno = { ...ana, userId: id(2), username: "bruno", displayName: "Bruno Paz" };
const cancelOnly = { ...ana, userId: id(3) };
const globalReader = { ...bruno, userId: id(4) };
const admin = { ...bruno, userId: id(5), role: "administrador" };
const revalidated = [];
let db;
let session;

function loadModule(entry, hooks = {}) {
  const compiled = new Map();
  let transactionClient;
  const mocks = {
    auth: {
      currentSession: async () => session,
      isStaffRole: (role) => ["vendedor", "administrador"].includes(role),
      normalizeRole: (role) => role,
      sessionNeedsIdentityValidation: () => false,
    },
    db: {
      queryWithCompanyContext: (_companyId, sql, params) => (transactionClient ?? db).query(sql, params),
      async withCompanyContext(_companyId, callback) {
        await hooks.beforeTransaction?.();
        return db.transaction(async (client) => {
          // PGlite has a single connection. Simulate a committed change immediately before the quote read.
          transactionClient = client;
          try {
            return await callback({
              async query(sql, params) {
                hooks.onTransactionQuery?.(sql, params);
                if (/FROM quotes\b/i.test(sql)) await hooks.beforeQuoteRead?.(client);
                return client.query(sql, params);
              },
            });
          } finally {
            transactionClient = undefined;
          }
        });
      },
    },
    "next/cache": { revalidatePath: (path) => revalidated.push(path) },
    "next/server": {},
    "server-only": {},
    // The discard path doesn't convert leads or load customer dashboards.
    "catalog-management": {},
    "customer-accounts": {},
    "customer-follow-up": {},
    pricing: {},
    "vendor-profile": {},
  };
  function load(specifier) {
    const name = specifier.replace(/^(?:@\/lib\/|\.\/)/, "").replace(/\.ts$/, "");
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith("node:")) return {};
    if (compiled.has(name)) return compiled.get(name).exports;
    const path = name.startsWith("app/") ? name : `lib/${name}`;
    const source = readFileSync(new URL(`../src/${path}.ts`, import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const loaded = { exports: {} };
    compiled.set(name, loaded);
    Function("require", "module", "exports", outputText)(load, loaded, loaded.exports);
    return loaded.exports;
  }
  return load(entry);
}

function loadActions() {
  return loadModule("app/sales-engine/pipeline/actions");
}

function lossForm(kind, documentId, reason) {
  const form = new FormData();
  form.set(`${kind}Id`, documentId);
  form.set("reason", reason);
  return form;
}

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

function lead(documentId) {
  return rows("SELECT stage, updated_at, next_followup FROM crm_leads WHERE id = $1", [documentId]);
}

function quote(documentId) {
  return rows("SELECT status, updated_at FROM quotes WHERE id = $1", [documentId]);
}

function leadAudit(documentId) {
  return rows(`SELECT empresa_id::int, seller_id, activity_type, outcome, source_bucket, notes, next_followup
    FROM crm_sales_activities WHERE lead_id = $1`, [documentId]);
}

function quoteAudit(documentId) {
  return rows(`SELECT empresa_id::int, seller_id, mission_key, mission_kind, customer_id, resolution, notes
    FROM sales_mission_completions WHERE entity_id = $1`, [documentId]);
}

before(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE starlim_app;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE TABLE empresas (id bigint PRIMARY KEY);
    CREATE TABLE audit_log (
      actor_id uuid, empresa_id bigint, action text, entity_table text, entity_id text,
      old_data jsonb, new_data jsonb, created_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE profiles (id uuid PRIMARY KEY);
    CREATE TABLE clients (id uuid PRIMARY KEY, empresa_id bigint, assigned_seller text);
    CREATE TABLE quotes (
      id uuid PRIMARY KEY, empresa_id bigint, quote_number text, client_id uuid, status text,
      seller_id uuid, created_by_profile_id uuid, updated_at timestamptz DEFAULT NOW()
    );
    CREATE TABLE usuario_empresa (id_usuario uuid, empresa_id bigint, activo boolean);
    CREATE TABLE app_permissions (key text, sensitive boolean);
    CREATE TABLE role_permissions (role text, permission_key text);
    CREATE TABLE profile_permissions (profile_id uuid, empresa_id bigint, permission_key text);
    INSERT INTO empresas VALUES (1), (2);
    INSERT INTO profiles VALUES ('${id(1)}'), ('${id(2)}'), ('${id(3)}'), ('${id(4)}'), ('${id(5)}');
    INSERT INTO clients VALUES ('${id(10)}', 1, 'ANA RUIZ'), ('${id(11)}', 1, 'Bruno');
    INSERT INTO app_permissions VALUES ('crm.ver', false), ('presupuestos.cancelar', false), ('clientes.ver_todos', false);
    INSERT INTO profile_permissions VALUES
      ('${id(1)}', 1, 'crm.ver'), ('${id(1)}', 1, 'presupuestos.cancelar'), ('${id(2)}', 1, 'crm.ver'),
      ('${id(3)}', 1, 'presupuestos.cancelar'), ('${id(4)}', 1, 'crm.ver'), ('${id(4)}', 1, 'clientes.ver_todos');
  `);
  for (const migration of [
    "migrations/20260811000000_crm_leads.sql",
    "supabase/migrations/20260827032733_crm_sales_activity_tracking.sql",
    "supabase/migrations/20261022155028_sales_mission_completion_cycles.sql",
    "supabase/migrations/20261201000100_sales_mission_dismissal_reasons.sql",
  ]) {
    await db.exec(readFileSync(new URL(`../../../${migration}`, import.meta.url), "utf8"));
  }
  await db.exec("ALTER TABLE crm_leads ADD COLUMN business_segment text");
});

beforeEach(async () => {
  session = ana;
  revalidated.length = 0;
  await db.exec(`
    TRUNCATE crm_leads, crm_sales_activities, quotes, sales_mission_completions, audit_log;
    UPDATE clients SET assigned_seller = 'ANA RUIZ' WHERE id = '${id(10)}';
    INSERT INTO crm_leads (id, empresa_id, assigned_seller, name, stage, next_followup, updated_at) VALUES
      ('${id(20)}', 1, ' Ana ', 'Prospecto Ana', 'contactado', '2026-12-27', '2026-11-01'),
      ('${id(21)}', 1, 'Bruno', 'Prospecto Bruno', 'nuevo', NULL, '2026-11-01'),
      ('${id(22)}', 2, 'Ana', 'Prospecto otra empresa', 'nuevo', NULL, '2026-11-01'),
      ('${id(23)}', 1, 'Ana', 'Prospecto convertido', 'convertido', NULL, '2026-11-01'),
      ('${id(24)}', 1, 'Ana', 'Prospecto de archivo', 'descartado', NULL, '2026-11-01');
    INSERT INTO quotes VALUES
      ('${id(30)}', 1, 'P-30', '${id(10)}', 'pendiente', '${id(2)}', NULL, '2026-11-01'),
      ('${id(31)}', 1, 'P-31', '${id(11)}', 'pendiente', '${id(2)}', '${id(2)}', '2026-11-01'),
      ('${id(32)}', 2, 'P-32', NULL, 'pendiente', '${id(1)}', '${id(1)}', '2026-11-01'),
      ('${id(33)}', 1, 'P-33', NULL, 'aceptada', '${id(1)}', NULL, '2026-11-01'),
      ('${id(34)}', 1, '${id(31)}', NULL, 'pendiente', NULL, '${id(1)}', '2026-11-01'),
      ('${id(35)}', 1, 'P-35', NULL, 'rechazada', '${id(1)}', '${id(1)}', '2026-11-01');
  `);
});

after(async () => db?.close());

test("only lead and quote loss actions are exported", () => {
  assert.deepEqual(Object.keys(loadActions()).sort(), [
    "closePipelineLeadAsLostAction", "closePipelineQuoteAsLostAction",
  ]);
});

test("lead discard requires the source seller even with global pipeline read access", async () => {
  const { discardPipelineLead } = loadModule("sales-pipeline");
  const input = { leadId: id(20), reason: "Sin interés" };
  for (const other of [bruno, globalReader, admin]) {
    await assert.rejects(discardPipelineLead(other, input), { status: 404 });
  }
  assert.equal((await lead(id(20)))[0].stage, "contactado");
  assert.deepEqual(await leadAudit(id(20)), []);
});

test("lead discard requires CRM access and an in-company document", async () => {
  const { discardPipelineLead } = loadModule("sales-pipeline");
  await assert.rejects(discardPipelineLead(cancelOnly, { leadId: id(20), reason: "Sin interés" }), { status: 403 });
  await assert.rejects(discardPipelineLead(ana, { leadId: id(22), reason: "Sin interés" }), { status: 404 });
  assert.equal((await lead(id(20)))[0].stage, "contactado");
  assert.equal((await lead(id(22)))[0].stage, "nuevo");
  assert.deepEqual(await leadAudit(id(20)), []);
  assert.deepEqual(await leadAudit(id(22)), []);
});

test("quote rejection requires CRM read, quote cancellation and exact document access", async () => {
  const { rejectPipelineQuote } = loadModule("sales-pipeline");
  for (const [actor, documentId] of [
    [bruno, id(31)], [cancelOnly, id(30)], [ana, id(31)], [ana, id(32)],
  ]) {
    await assert.rejects(rejectPipelineQuote(actor, { quoteId: documentId, reason: "Sin interés" }), { status: 403 });
    assert.equal((await quote(documentId))[0].status, "pendiente");
    assert.deepEqual(await quoteAudit(documentId), []);
  }
});

test("quote rejection denies former portfolio access after reassignment during the transaction handoff", async () => {
  const { rejectPipelineQuote } = loadModule("sales-pipeline", {
    beforeTransaction: () => db.query("UPDATE clients SET assigned_seller = 'Bruno' WHERE id = $1", [id(10)]),
  });
  await assert.rejects(rejectPipelineQuote(ana, { quoteId: id(30), reason: "Sin interés" }), { status: 403 });
  assert.equal((await quote(id(30)))[0].status, "pendiente");
  assert.deepEqual(await quoteAudit(id(30)), []);
});

test("portfolio quote rejection locks the assigned client in the same transaction after locking the quote", async () => {
  const transactionQueries = [];
  const { rejectPipelineQuote } = loadModule("sales-pipeline", {
    onTransactionQuery: (sql, params) => transactionQueries.push({ sql, params }),
  });
  await rejectPipelineQuote(ana, { quoteId: id(30), reason: "Sin interés" });
  const quoteLock = transactionQueries.findIndex(({ sql }) => /FROM quotes\b[\s\S]*FOR UPDATE/i.test(sql));
  const clientLock = transactionQueries.findIndex(({ sql }) => /FROM clients\b[\s\S]*FOR (SHARE|NO KEY UPDATE|UPDATE)/i.test(sql));
  const quoteUpdate = transactionQueries.findIndex(({ sql }) => /UPDATE quotes\b/i.test(sql));
  assert.ok(quoteLock >= 0 && clientLock > quoteLock && quoteUpdate > clientLock);
  assert.ok(transactionQueries[clientLock].params.includes(id(10)));
  assert.equal((await quote(id(30)))[0].status, "rechazada");
});

test("quote rejection keeps seller and creator access after a client reassignment", async () => {
  const { rejectPipelineQuote } = loadModule("sales-pipeline", {
    beforeTransaction: () => db.query("UPDATE clients SET assigned_seller = 'Bruno' WHERE id = $1", [id(10)]),
  });
  await db.query("UPDATE quotes SET seller_id = $1 WHERE id = $2", [ana.userId, id(30)]);
  await db.query("UPDATE quotes SET client_id = $1 WHERE id = $2", [id(10), id(34)]);
  for (const quoteId of [id(30), id(34)]) {
    await rejectPipelineQuote(ana, { quoteId, reason: "Sin interés" });
    assert.equal((await quote(quoteId))[0].status, "rechazada");
  }
});

test("loss commands reject invalid UUIDs, empty reasons and reasons over 500 characters", async () => {
  const { discardPipelineLead, rejectPipelineQuote } = loadModule("sales-pipeline");
  for (const [command, key, documentId] of [
    [discardPipelineLead, "leadId", id(20)], [rejectPipelineQuote, "quoteId", id(30)],
  ]) {
    for (const [value, reason] of [
      ["not-a-uuid", "Sin interés"], [documentId, " \t "], [documentId, "a".repeat(501)],
    ]) {
      await assert.rejects(command(ana, { [key]: value, reason }), { status: 400 });
    }
  }
  assert.equal((await lead(id(20)))[0].stage, "contactado");
  assert.equal((await quote(id(30)))[0].status, "pendiente");
  assert.deepEqual(await leadAudit(id(20)), []);
  assert.deepEqual(await quoteAudit(id(30)), []);
});

test("the lead action discards the source, clears follow-up and records the first reason once", async () => {
  const { closePipelineLeadAsLostAction } = loadActions();
  const result = await closePipelineLeadAsLostAction(lossForm("lead", id(20), "  Cambió de proveedor. \n"));
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(revalidated, ["/sales-engine/pipeline"]);
  const [closed] = await lead(id(20));
  assert.equal(closed.stage, "descartado");
  assert.equal(closed.next_followup, null);
  assert.ok(closed.updated_at > new Date("2026-11-01"));
  assert.deepEqual(await closePipelineLeadAsLostAction(lossForm("lead", id(20), "Otro motivo")), { ok: true });
  assert.deepEqual(await lead(id(20)), [closed]);
  assert.deepEqual(await leadAudit(id(20)), [{
    empresa_id: 1, seller_id: ana.userId, activity_type: "seguimiento", outcome: "no_interesado",
    source_bucket: "lead", notes: "Cambió de proveedor.", next_followup: null,
  }]);
});

test("the quote action persists a linked service rejection once and refreshes the pipeline", async () => {
  const { closePipelineQuoteAsLostAction } = loadActions();
  const reason = "a".repeat(500);
  const result = await closePipelineQuoteAsLostAction(lossForm("quote", id(30).toUpperCase(), ` ${reason} \n`));
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(revalidated, ["/sales-engine/pipeline"]);
  const [closed] = await quote(id(30));
  assert.equal(closed.status, "rechazada");
  assert.ok(closed.updated_at > new Date("2026-11-01"));
  assert.deepEqual(await closePipelineQuoteAsLostAction(lossForm("quote", id(30), "Otro motivo")), { ok: true });
  assert.deepEqual(await quote(id(30)), [closed]);
  assert.deepEqual(await quoteAudit(id(30)), [{
    empresa_id: 1, seller_id: ana.userId, mission_key: `quote-${id(30)}`, mission_kind: "presupuesto",
    customer_id: id(10), resolution: "service_rejected", notes: reason,
  }]);
});

test("already lost historical sources can be retried without changing their closure dates", async () => {
  const { discardPipelineLead, rejectPipelineQuote } = loadModule("sales-pipeline");
  const originalLead = await lead(id(24));
  const originalQuote = await quote(id(35));
  await discardPipelineLead(ana, { leadId: id(24), reason: "Reintento" });
  await rejectPipelineQuote(ana, { quoteId: id(35), reason: "Reintento" });
  assert.deepEqual(await lead(id(24)), originalLead);
  assert.deepEqual(await quote(id(35)), originalQuote);
  assert.deepEqual(await leadAudit(id(24)), []);
  assert.deepEqual(await quoteAudit(id(35)), []);
});

test("a pending legacy rejection is persisted without duplicating its existing resolution", async () => {
  await db.query(`INSERT INTO sales_mission_completions
    (empresa_id, seller_id, mission_key, mission_kind, entity_id, customer_id, next_followup_on, resolution, notes)
    VALUES (1, $1, $2, 'presupuesto', $3, $4, '2026-12-01', 'service_rejected', 'Motivo previo')`,
  [bruno.userId, `quote-${id(30)}`, id(30), id(10)]);
  const original = await quoteAudit(id(30));
  const { rejectPipelineQuote } = loadModule("sales-pipeline");
  await rejectPipelineQuote(ana, { quoteId: id(30), reason: "Reintento" });
  assert.equal((await quote(id(30)))[0].status, "rechazada");
  assert.deepEqual(await quoteAudit(id(30)), original);
});

test("loss commands leave converted leads and accepted quotes intact", async () => {
  const { discardPipelineLead, rejectPipelineQuote } = loadModule("sales-pipeline");
  await assert.rejects(discardPipelineLead(ana, { leadId: id(23), reason: "Sin interés" }), { status: 409 });
  await assert.rejects(rejectPipelineQuote(ana, { quoteId: id(33), reason: "Sin interés" }), { status: 409 });
  assert.equal((await lead(id(23)))[0].stage, "convertido");
  assert.equal((await quote(id(33)))[0].status, "aceptada");
  assert.deepEqual(await leadAudit(id(23)), []);
  assert.deepEqual(await quoteAudit(id(33)), []);
});

test("an audit insert failure rolls back the source status for both commands", async () => {
  const { discardPipelineLead, rejectPipelineQuote } = loadModule("sales-pipeline");
  await db.exec(`
    ALTER TABLE crm_sales_activities ADD CHECK (notes <> 'Falla de auditoría');
    ALTER TABLE sales_mission_completions ADD CHECK (notes <> 'Falla de auditoría');
  `);
  const originalLead = await lead(id(20));
  const originalQuote = await quote(id(30));
  await assert.rejects(discardPipelineLead(ana, { leadId: id(20), reason: "Falla de auditoría" }), { code: "23514" });
  await assert.rejects(rejectPipelineQuote(ana, { quoteId: id(30), reason: "Falla de auditoría" }), { code: "23514" });
  assert.deepEqual(await lead(id(20)), originalLead);
  assert.deepEqual(await quote(id(30)), originalQuote);
  assert.deepEqual(await leadAudit(id(20)), []);
  assert.deepEqual(await quoteAudit(id(30)), []);
});

test("server actions return inline failures without invalidating the pipeline", async () => {
  const { closePipelineLeadAsLostAction, closePipelineQuoteAsLostAction } = loadActions();
  const upload = new Blob(["Not a text field"]);
  const invalidLead = await closePipelineLeadAsLostAction(lossForm("lead", id(20), upload));
  const invalidQuote = await closePipelineQuoteAsLostAction(lossForm("quote", id(31), "Sin interés"));
  session = null;
  const signedOut = await closePipelineLeadAsLostAction(lossForm("lead", id(20), "Sin interés"));
  for (const result of [invalidLead, invalidQuote, signedOut]) {
    assert.equal(result.ok, false);
    assert.ok(result.error);
  }
  assert.deepEqual(revalidated, []);
  assert.equal((await lead(id(20)))[0].stage, "contactado");
  assert.equal((await quote(id(31)))[0].status, "pendiente");
});

function reschedule(quoteId) {
  return { kind: "presupuesto", entityId: quoteId, missionKey: `quote-${quoteId}`, nextFollowupOn: "2026-12-29" };
}

test("rescheduling locks the exact company quote then the current client before writing the completion", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
  const queries = [];
  const { completeSalesMission } = loadModule("sales-missions", {
    onTransactionQuery: (sql, params) => queries.push({ sql, params }),
  });
  await completeSalesMission(ana, reschedule(id(30)));
  const quoteLock = queries.findIndex(({ sql }) => /FROM quotes\b[\s\S]*FOR UPDATE/i.test(sql));
  const clientLock = queries.findIndex(({ sql }) => /FROM clients\b[\s\S]*FOR SHARE/i.test(sql));
  const write = queries.findIndex(({ sql }) => /INSERT INTO sales_mission_completions/i.test(sql));
  assert.ok(quoteLock >= 0 && clientLock > quoteLock && write > clientLock);
  assert.deepEqual(queries[quoteLock].params, [id(30), 1]);
  assert.doesNotMatch(queries[quoteLock].sql, /quote_number/i);
  assert.equal((await quoteAudit(id(30)))[0].customer_id, id(10));
  for (const n of [31, 32]) {
    await assert.rejects(completeSalesMission(ana, reschedule(id(n))), { status: 403 });
    assert.deepEqual(await quoteAudit(id(n)), []);
  }
  for (const [actor, n] of [[admin, 31], [ana, 34], [bruno, 30]]) {
    await completeSalesMission(actor, reschedule(id(n)));
    assert.ok((await quoteAudit(id(n))).some(({ seller_id }) => seller_id === actor.userId));
  }
});

for (const [change, sql, status] of [
  ["client reassignment", "UPDATE clients SET assigned_seller = 'Bruno' WHERE id = $1", 403],
  ["concurrent rejection", "UPDATE quotes SET status = 'rechazada' WHERE id = $1", 404],
]) {
  test(`rescheduling denied after ${change} before the quote lock leaves no completion`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
    const { completeSalesMission } = loadModule("sales-missions", {
      beforeQuoteRead: (client) => client.query(sql, [status === 403 ? id(10) : id(30)]),
    });
    await assert.rejects(completeSalesMission(ana, reschedule(id(30))), { status });
    assert.deepEqual(await quoteAudit(id(30)), []);
  });
}

test("a historical service rejection prevents new scheduling even while the document says pending", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-22T15:00:00Z") });
  await db.query(`INSERT INTO sales_mission_completions
    (empresa_id, seller_id, mission_key, mission_kind, entity_id, customer_id, next_followup_on, resolution, notes)
    VALUES (1, $1, $2, 'presupuesto', $3, $4, '2026-12-01', 'service_rejected', 'Motivo previo')`,
  [bruno.userId, `quote-${id(30)}`, id(30), id(10)]);
  const before = await quoteAudit(id(30));
  const { completeSalesMission } = loadModule("sales-missions");
  await assert.rejects(completeSalesMission(ana, reschedule(id(30))), { status: 404 });
  assert.deepEqual(await quoteAudit(id(30)), before);
});
