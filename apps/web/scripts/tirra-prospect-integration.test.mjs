import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { PGlite } from "@electric-sql/pglite";
import * as core from "../src/lib/tirra-shortcuts-core.ts";
import * as capture from "../src/lib/tirra-capture-domain.ts";
import * as assignment from "../src/lib/prospect-assignment-core.ts";
import * as draft from "../src/lib/tirra-prospect-draft.ts";
const require = createRequire(import.meta.url);
function load(path, aliases) {
  const m = { exports: {} };
  const js = ts.transpileModule(
    readFileSync(new URL("../src/" + path, import.meta.url), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  Function(
    "require",
    "module",
    "exports",
    js,
  )(
    (key) => (Object.hasOwn(aliases, key) ? aliases[key] : require(key)),
    m,
    m.exports,
  );
  return m.exports;
}
class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const actor = "a486fbfe-243c-4954-8ae9-6dcd9df89278",
  seller = "650631cb-1945-4e62-ac1e-55e80a293cc0",
  leadId = "379dce16-81fd-4f35-a6b5-d5ba0452f991",
  secret = "test-only-long-secret-not-production-credential";
async function fixture(enableProspects = true) {
  const db = new PGlite();
  await db.exec(
    `CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE starlim_app;CREATE ROLE service_role;CREATE TABLE empresas(id bigint PRIMARY KEY,activa boolean);CREATE TABLE profiles(id uuid PRIMARY KEY,full_name text,username text,email text,role text,active boolean);CREATE TABLE usuario_empresa(id_usuario uuid,empresa_id bigint,role text,activo boolean);CREATE TABLE crm_leads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),empresa_id bigint,assigned_seller text,name text,phone text,email text,locality text,source text,stage text,next_followup date,notes text,created_by text,business_segment text,converted_client_id uuid,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());CREATE TABLE test_created_customers(id uuid PRIMARY KEY,owner text);CREATE TABLE audit_log(actor_id uuid,action text,entity_table text,entity_id text,old_data jsonb,new_data jsonb,empresa_id bigint);`,
  );
  for (const file of [
    "20261203140000_tirra_action_proposals.sql",
    "20261204233314_tirra_shortcuts_devices.sql",
    "20261210185454_tirra_prospect_assignment.sql",
  ])
    await db.exec(
      readFileSync(
        new URL("../../../supabase/migrations/" + file, import.meta.url),
        "utf8",
      ),
    );
  await db.exec("INSERT INTO empresas VALUES(1,true),(2,true)");
  for (const [id, name, role] of [
    [actor, "Augusto", "administrador"],
    [seller, "Francisco", "vendedor"],
  ]) {
    await db.query("INSERT INTO profiles VALUES($1,$2,$2,$3,$4,true)", [
      id,
      name,
      name + "@example.test",
      role,
    ]);
    await db.query("INSERT INTO usuario_empresa VALUES($1,1,$2,true)", [
      id,
      role,
    ]);
  }
  await db.query(
    "INSERT INTO crm_leads(id,empresa_id,assigned_seller,name,phone,email,locality,source,stage,notes,created_by) VALUES($1,1,'Augusto','El Molino','3511111111','','Córdoba','Agenda','nuevo','','Augusto')",
    [leadId],
  );
  const session = {
    companyId: 1,
    userId: actor,
    role: "administrador",
    displayName: "Augusto",
    username: "Augusto",
    email: "Augusto@example.test",
    companyName: "StarLim",
    expiresAt: 0,
  };
  const device = await core.createDevice(
    db,
    session,
    "iPhone de prueba",
    new Date(),
    enableProspects,
  );
  await db.exec(`CREATE TABLE crm_prospect_states(empresa_id bigint,prospect_key text,notes text DEFAULT '',excluded_reason text,excluded_at timestamptz,restored_at timestamptz,assigned_seller_id uuid,assigned_seller_name text,assigned_at timestamptz,assigned_by uuid,updated_at timestamptz,PRIMARY KEY(empresa_id,prospect_key));CREATE TABLE crm_prospect_assignment_events(empresa_id bigint,prospect_key text,previous_seller_id uuid,previous_seller_name text,assigned_seller_id uuid,assigned_seller_name text,actor_id uuid,actor_name text,event_type text);`);
  let candidateSql='';
  const candidateClient={query:async(sql,params)=>{if(sql===candidateSql)return db.query(`SELECT 'lead:'||id AS source_key,'lead' AS source_type,name,phone,email,'' AS address,locality,business_segment,notes,NULL AS last_purchase_at,'0' AS quote_count,NULL AS last_quote_at,NULL AS last_quote_amount,'' AS last_quote_status,'/crm/leads' AS href FROM crm_leads WHERE empresa_id=$1 AND stage IN ('nuevo','contactado','interesado') AND converted_client_id IS NULL`,params);return db.query(sql,params);}};
  const transaction = async (companyId, fn) => {
    await db.exec("BEGIN");
    try {
      await db.query("SELECT set_config('app.current_empresa_id',$1,true)", [
        String(companyId),
      ]);
      const r = await fn(candidateClient);
      await db.exec("COMMIT");
      return r;
    } catch (e) {
      await db.exec("ROLLBACK");
      throw e;
    }
  };
  const aliases = {
    "server-only": {},
    "@/lib/api-response": {
      ApiError,
      ok: (x) => Response.json({ ok: true, ...x }),
      handleApiError: (e) =>
        Response.json(
          { ok: false, error: e.message },
          { status: e.status ?? 500 },
        ),
    },
    "@/lib/auth": { validateSessionIdentity: async () => session },
    "@/lib/db": {
      getDbPool: () => ({
        connect: async () => ({
          query: (...a) => db.query(...a),
          release: () => {},
        }),
      }),
      withCompanyContext: transaction,
      clearReadQueryCache: () => {},
      queryWithCompanyContext: (companyId, sql, params) =>
        transaction(companyId, (tx) => tx.query(sql, params)),
    },
    "@/lib/env": { envValue: () => secret },
    "@/lib/tirra-capture-domain": capture,
    "@/lib/tirra-shortcuts-core": core,
    "@/lib/prospect-assignment-core": assignment,
    "@/lib/tirra-prospect-draft": draft,
    "@/lib/tirra-capture-access": {
      assertCapturePilot: (s) => {
        if (!capture.isCapturePilot(s)) throw new ApiError(403, "No piloto");
      },
      searchCaptureCustomers: async () => {
        throw Error("No debe consultar clientes");
      },
    },
    "@/lib/route-auth": {
      requireApiSession: async () => session,
      requireSessionPermission: async () => {},
      CRM_READ_PERMISSION: { resource: "crm", action: "ver" },
      sessionAllows: async () => true,
      isFullAccessRole: (role) => ["administrador","jefe"].includes(role),
    },
    "@/lib/crm": { sellerCandidates: () => ["AUGUSTO"] },
    "@/lib/catalog-management": {
      createCustomer: async (_company, input) => {
        const id = "650631cb-1945-4e62-ac1e-55e80a293cc9";
        await db.query("INSERT INTO test_created_customers VALUES($1,$2)", [
          id,
          input.assignedSeller,
        ]);
        return { id };
      },
      createCustomerWithClient: async (_company, input, tx) => {
        const id = "650631cb-1945-4e62-ac1e-55e80a293cc9";
        await tx.query("INSERT INTO test_created_customers VALUES($1,$2)", [
          id,
          input.assignedSeller,
        ]);
        return { id };
      },
    },
    "@/lib/request-body": {},
    "@/lib/timezone": {
      localDateIso: (date) =>
        date ? date.toISOString().slice(0, 10) : "2026-12-10",
    },
    "@/lib/tasks": {
      createTaskWithClient: () => {
        throw Error("No debe crear tareas");
      },
    },
    "@/lib/customer-access": {
      assertCustomerAccess: () => {
        throw Error("No debe modificar clientes");
      },
    },
    "@/lib/tirra-capture-core": {
      appendCapturedNote: () => {
        throw Error("No debe guardar observaciones");
      },
    },
  };
  aliases["@/lib/prospect-base-domain"] = load("lib/prospect-base-domain.ts",aliases);
  aliases["@/lib/prospect-base"] = load("lib/prospect-base.ts",aliases);
  candidateSql=aliases["@/lib/prospect-base"].PROSPECT_CANDIDATES_SQL;
  aliases["@/lib/leads-domain"] = load("lib/leads-domain.ts", aliases);
  aliases["@/lib/leads"] = load("lib/leads.ts", aliases);
  aliases["@/lib/supervisor-lab/action-proposal-domain"] = load(
    "lib/supervisor-lab/action-proposal-domain.ts",
    aliases,
  );
  aliases["@/lib/supervisor-lab/action-proposals"] = load(
    "lib/supervisor-lab/action-proposals.ts",
    aliases,
  );
  aliases["@/lib/supervisor-lab/action-execution"] = load(
    "lib/supervisor-lab/action-execution.ts",
    aliases,
  );
  aliases["@/lib/tirra-shortcuts-auth"] = load(
    "lib/tirra-shortcuts-auth.ts",
    aliases,
  );
  aliases["@/lib/tirra-shortcut-prospects"] = load(
    "lib/tirra-shortcut-prospects.ts",
    aliases,
  );
  const preview = {
    intent: "prospect_assign",
    customerHint: "El Molino",
    sellerHint: "Francisco",
    note: "",
    phone: "",
    email: "",
    locality: "",
    businessSegment: "",
    transcript: "Asigná el prospecto El Molino a Francisco",
    warnings: [],
    sourceHash: "a".repeat(64),
  };
  aliases["@/lib/tirra-capture-preview"] = {
    readLimitedJson: (r) => r.json(),
    readCapturePreview: async () => preview,
  };
  const prepare = load("app/api/tirra/shortcuts/prepare/route.ts", aliases),
    confirm = load("app/api/tirra/shortcuts/confirm/route.ts", aliases);
  function request(body) {
    return new Request("https://erp.test", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + device.token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  }
  return {
    db,
    base: aliases["@/lib/prospect-base"],
    preview,
    leads: aliases["@/lib/leads"],
    helpers: load("lib/prospect-assignment.ts", aliases),
    proposals: aliases["@/lib/supervisor-lab/action-proposals"],
    executor:
      aliases["@/lib/supervisor-lab/action-execution"].executeTirraAction,
    prepare: () => prepare.POST(request({ text: preview.transcript })),
    confirm: (body) => confirm.POST(request(body)),
    session,
    device,
  };
}
test("Siri prepara sin asignar; confirmar asigna y reintentar no repite auditoría", async () => {
  const f = await fixture();
  try {
    const r = await f.prepare();
    assert.equal(r.status, 200);
    const d = await r.json(),
      choice = Object.values(d.choices)[0];
    assert.match(choice.summary, /Augusto/);
    assert.match(choice.summary, /Francisco/);
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Augusto",
    );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await f.confirm({ draft: choice.draft, decision: "confirm" })).status,
        200,
      );
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Francisco",
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM audit_log WHERE action='crm.lead.assigned'",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.db.close();
  }
});
test("las claves anteriores no reciben permiso de prospectos por actualizar el servidor", async () => {
  const f = await fixture(false);
  try {
    const r = await f.prepare();
    assert.equal(r.status, 403);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM tirra_action_proposals"))
        .rows[0].n,
      0,
    );
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Augusto",
    );
  } finally {
    await f.db.close();
  }
});
test("la baja del vendedor entre preparación y confirmación bloquea la asignación", async () => {
  const f = await fixture();
  try {
    const choice = Object.values((await (await f.prepare()).json()).choices)[0];
    await f.db.query("UPDATE profiles SET active=false WHERE id=$1", [seller]);
    const r = await f.confirm({ draft: choice.draft, decision: "confirm" });
    assert.equal(r.status, 409);
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Augusto",
    );
  } finally {
    await f.db.close();
  }
});
test("el alta conserva creador y asigna al vendedor elegido; repetir alta bloquea duplicados", async () => {
  const f = await fixture();
  try {
    Object.assign(f.preview, {
      intent: "prospect_create",
      customerHint: "Restaurante Nuevo",
      phone: "3512222222",
      note: "Solicita lista de descartables.",
      businessSegment: "Restaurante",
      email: "compras@example.test",
    });
    const choice = Object.values((await (await f.prepare()).json()).choices)[0];
    assert.match(choice.summary, /compras@example\.test/);
    assert.match(choice.summary, /Restaurante/);
    assert.equal(
      (await f.confirm({ draft: choice.draft, decision: "confirm" })).status,
      200,
    );
    const row = (
      await f.db.query(
        "SELECT assigned_seller,created_by FROM crm_leads WHERE name='Restaurante Nuevo'",
      )
    ).rows[0];
    assert.equal(row.assigned_seller, "Francisco");
    assert.equal(row.created_by, "Augusto");
    const second = Object.values((await (await f.prepare()).json()).choices)[0];
    assert.equal(
      (await f.confirm({ draft: second.draft, decision: "confirm" })).status,
      409,
    );
    assert.equal(
      (
        await f.db.query(
          "SELECT count(*)::int n FROM crm_leads WHERE name='Restaurante Nuevo'",
        )
      ).rows[0].n,
      1,
    );
  } finally {
    await f.db.close();
  }
});

test("el chat prepara una asignación con responsable visible y usa la misma confirmación transaccional", async () => {
  const f = await fixture();
  try {
    const r = await f.helpers.prepareProspectAssignment(
      f.session,
      "Asigná El Molino a Francisco",
      "El Molino",
      "Francisco",
    );
    assert.equal(r.proposal.actionType, "prospect_assign");
    assert.equal(r.proposal.payload.expectedSeller, "Augusto");
    assert.equal(r.proposal.payload.sellerName, "Francisco");
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Augusto",
    );
    await f.proposals.confirmActionProposal(
      f.session,
      r.proposal.id,
      { decision: "confirm" },
      (p, c, tx) => f.executor(f.session, p, c, tx),
    );
    assert.equal(
      (await f.db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Francisco",
    );
  } finally {
    await f.db.close();
  }
});
test("el chat pide aclaración entre prospectos similares y no prepara una asignación al primero", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      "INSERT INTO crm_leads(empresa_id,name,phone,assigned_seller,stage) VALUES(1,'El Molino Centro','3513333333','Augusto','nuevo')",
    );
    const r = await f.helpers.prepareProspectAssignment(
      f.session,
      "Asigná Molino",
      "Molino",
      "Francisco",
    );
    assert.equal(r.needsClarification, true);
    assert.equal(r.leads.length, 2);
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM tirra_action_proposals"))
        .rows[0].n,
      0,
    );
  } finally {
    await f.db.close();
  }
});

test("la conversión y el cambio de estado son atómicos: si falla el prospecto, no queda un cliente huérfano", async () => {
  const f = await fixture();
  try {
    await f.db.exec(
      "CREATE FUNCTION fail_conversion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.stage='convertido' THEN RAISE EXCEPTION 'forced-conversion-failure'; END IF; RETURN NEW; END $$;CREATE TRIGGER fail_conversion BEFORE UPDATE ON crm_leads FOR EACH ROW EXECUTE FUNCTION fail_conversion();",
    );
    await assert.rejects(
      f.leads.convertLeadToClient(
        f.session,
        "379dce16-81fd-4f35-a6b5-d5ba0452f991",
        "Remito",
      ),
      /forced-conversion-failure/,
    );
    assert.equal(
      (await f.db.query("SELECT count(*)::int n FROM test_created_customers"))
        .rows[0].n,
      0,
    );
    assert.equal(
      (await f.db.query("SELECT stage FROM crm_leads")).rows[0].stage,
      "nuevo",
    );
  } finally {
    await f.db.close();
  }
});

test("Asignación sincroniza dueño compartido y revierte cambios si el dueño cambió",async()=>{
 const f=await fixture();try{
  const r=await f.prepare();assert.equal(r.status,200);const prepared=await r.json();const choice=Object.values(prepared.choices)[0];
  await f.db.query("INSERT INTO crm_prospect_states(empresa_id,prospect_key,assigned_seller_id,assigned_seller_name,assigned_at) VALUES(1,$1,$2,'Augusto',now())",['lead:'+leadId,actor]);
  const rejected=await f.confirm({draft:choice.draft,decision:"confirm"});assert.equal(rejected.status,409);
  assert.equal((await f.db.query('SELECT assigned_seller FROM crm_leads WHERE id=$1',[leadId])).rows[0].assigned_seller,'Augusto');
  assert.equal((await f.db.query("SELECT count(*)::int AS n FROM audit_log WHERE action='crm.lead.assigned'")).rows[0].n,0);
  const next=await(await f.prepare()).json();const accepted=await f.confirm({draft:Object.values(next.choices)[0].draft,decision:"confirm"});assert.equal(accepted.status,200);
  assert.equal((await f.db.query('SELECT assigned_seller_id::text AS id FROM crm_prospect_states WHERE prospect_key=$1',['lead:'+leadId])).rows[0].id,seller);
 }finally{await f.db.close();}
});

test("Shared-base claim cannot steal a legacy CRM owner",async()=>{const f=await fixture();try{
 const salesSession={...f.session,userId:seller,role:'vendedor',username:'Francisco',displayName:'Francisco'};
 await assert.rejects(f.base.claimProspect(salesSession,'lead:'+leadId),e=>e.status===403);
 assert.equal((await f.db.query('SELECT assigned_seller FROM crm_leads')).rows[0].assigned_seller,'Augusto');
}finally{await f.db.close();}});
test("Same-owner claim fills missing merged source states exactly once",async()=>{const f=await fixture();try{
 const prep=await(await f.prepare()).json();assert.equal((await f.confirm({draft:Object.values(prep.choices)[0].draft,decision:'confirm'})).status,200);
 const second='650631cb-1945-4e62-ac1e-55e80a293cc9';
 await f.db.query("INSERT INTO crm_leads(id,empresa_id,assigned_seller,name,phone,stage,created_by) VALUES($1,1,'Francisco','El Molino anexo','3511111111','nuevo','Augusto')",[second]);
 const salesSession={...f.session,userId:seller,role:'vendedor',username:'Francisco',displayName:'Francisco'};
 await f.base.claimProspect(salesSession,'lead:'+second);await f.base.claimProspect(salesSession,'lead:'+second);
 assert.equal((await f.db.query('SELECT count(*)::int AS n FROM crm_prospect_states WHERE assigned_seller_id=$1',[seller])).rows[0].n,2);
 assert.equal((await f.db.query('SELECT count(*)::int AS n FROM crm_prospect_assignment_events')).rows[0].n,2);
}finally{await f.db.close();}});

test("Runtime RLS company SELECT policy allows manager validation without company row locking",async()=>{const f=await fixture();try{
 await f.db.exec("GRANT USAGE ON SCHEMA public TO starlim_app;GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO starlim_app;ALTER TABLE empresas ENABLE ROW LEVEL SECURITY;CREATE POLICY tenant_company_read ON empresas FOR SELECT TO starlim_app USING(id=current_setting('app.current_empresa_id',true)::bigint);SET ROLE starlim_app;");
 await f.db.query("SELECT set_config('app.current_empresa_id','1',false)");
 const sellers=await assignment.findAssignmentSellers(f.db,f.session,'Francisco');assert.equal(sellers.length,1);
 await f.base.claimProspect(f.session,'lead:'+leadId);
}finally{await f.db.exec('RESET ROLE');await f.db.close();}});
test("A new merged lead after preparation invalidates confirmation without partial updates",async()=>{const f=await fixture();try{
 const prep=await(await f.prepare()).json();
 await f.db.query("INSERT INTO crm_leads(empresa_id,assigned_seller,name,phone,stage,created_by) VALUES(1,'Otra cartera','Otra sucursal','3511111111','nuevo','Augusto')");
 const response=await f.confirm({draft:Object.values(prep.choices)[0].draft,decision:'confirm'});assert.equal(response.status,409);
 const rows=await f.db.query('SELECT assigned_seller FROM crm_leads ORDER BY name');assert.deepEqual(rows.rows.map(r=>r.assigned_seller),['Augusto','Otra cartera']);
 assert.equal((await f.db.query('SELECT count(*)::int AS n FROM crm_prospect_assignment_events')).rows[0].n,0);
}finally{await f.db.close();}});
