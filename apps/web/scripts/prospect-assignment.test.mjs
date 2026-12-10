import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import {
  findAssignmentLeads,
  findAssignmentSellers,
  assignLeadWithClient,
  readAssignmentSeller,
} from "../src/lib/prospect-assignment-core.ts";
const actor = "a486fbfe-243c-4954-8ae9-6dcd9df89278",
  seller = "650631cb-1945-4e62-ac1e-55e80a293cc0",
  other = "650631cb-1945-4e62-ac1e-55e80a293cc1",
  lead = "379dce16-81fd-4f35-a6b5-d5ba0452f991";
const session = { companyId: 1, userId: actor, role: "administrador" };
const input = {
  leadId: lead,
  leadName: "El Molino",
  expectedSeller: "Augusto",
  sellerId: seller,
  sellerName: "Francisco",
};
async function fixture() {
  const db = new PGlite();
  await db.exec(
    `CREATE TABLE profiles(id uuid PRIMARY KEY,full_name text,username text,email text,role text,active boolean);CREATE TABLE usuario_empresa(id_usuario uuid,empresa_id bigint,role text,activo boolean);CREATE TABLE empresas(id bigint,activa boolean);CREATE TABLE crm_leads(id uuid PRIMARY KEY,empresa_id bigint,name text,phone text,email text,locality text,assigned_seller text,stage text,converted_client_id uuid,updated_at timestamptz);CREATE TABLE audit_log(actor_id uuid,action text,entity_table text,entity_id text,old_data jsonb,new_data jsonb,empresa_id bigint);INSERT INTO empresas VALUES(1,true),(2,true);`,
  );
  for (const [id, company, name] of [
    [actor, 1, "Augusto"],
    [seller, 1, "Francisco"],
    [other, 2, "Francisco"],
  ]) {
    await db.query("INSERT INTO profiles VALUES($1,$2,$2,$3,$4,true)", [
      id,
      name,
      "user@example.test",
      id === actor ? "administrador" : "vendedor",
    ]);
    await db.query("INSERT INTO usuario_empresa VALUES($1,$2,$3,true)", [
      id,
      company,
      id === actor ? "administrador" : "vendedor",
    ]);
  }
  await db.query(
    "INSERT INTO crm_leads VALUES($1,1,$2,$3,$4,$5,$6,$7,NULL,now())",
    [lead, "El Molino", "3511111111", "", "Córdoba", "Augusto", "nuevo"],
  );
  return db;
}
test("buscar limita empresa y vendedores activos; no adivina entre homónimos", async () => {
  const db = await fixture();
  try {
    assert.equal(
      (await findAssignmentSellers(db, session, "Francisco")).length,
      1,
    );
    assert.equal((await findAssignmentLeads(db, session, "Molino")).length, 1);
    await assert.rejects(
      findAssignmentLeads(db, { ...session, companyId: 2 }, "Molino"),
      /autoriz/,
    );
    await db.query("UPDATE profiles SET active=false WHERE id=$1", [seller]);
    assert.equal(
      (await findAssignmentSellers(db, session, "Francisco")).length,
      0,
    );
    await assert.rejects(readAssignmentSeller(db, session, seller), /activo/);
  } finally {
    await db.close();
  }
});
test("asignar cambia responsable, conserva prospecto y audita una vez aunque se repita", async () => {
  const db = await fixture();
  try {
    await assignLeadWithClient(db, session, input);
    assert.equal(
      (await db.query("SELECT assigned_seller FROM crm_leads")).rows[0]
        .assigned_seller,
      "Francisco",
    );
    assert.equal(
      (await assignLeadWithClient(db, session, input)).alreadyAssigned,
      true,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n,
      1,
    );
  } finally {
    await db.close();
  }
});
test("se bloquea otra empresa, operador sin permiso, vendedor inactivo y reasignación obsoleta", async () => {
  const db = await fixture();
  try {
    await assert.rejects(
      assignLeadWithClient(db, { ...session, role: "vendedor" }, input),
      /Administrador|Jefe/,
    );
    await assert.rejects(
      assignLeadWithClient(db, { ...session, companyId: 2 }, input),
    );
    await assert.rejects(
      assignLeadWithClient(db, session, { ...input, sellerId: other }),
    );
    await db.query("UPDATE crm_leads SET assigned_seller='Otro'");
    await assert.rejects(
      assignLeadWithClient(db, session, input),
      /responsable cambió/,
    );
    await db.query(
      "UPDATE crm_leads SET assigned_seller='Augusto',stage='convertido'",
    );
    await assert.rejects(assignLeadWithClient(db, session, input), /activo/);
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
});

test("una colisión con primer nombre o usuario de otro vendedor bloquea asignar", async () => {
  const db = await fixture();
  try {
    await db.query(
      "UPDATE profiles SET full_name='Francisco Pérez',username='fperez' WHERE id=$1",
      [other],
    );
    await db.query(
      "UPDATE usuario_empresa SET empresa_id=1 WHERE id_usuario=$1",
      [other],
    );
    await assert.rejects(
      readAssignmentSeller(db, session, seller),
      /alias|cartera|nombre/,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
});
test("el rol administrativo de una cookie vieja no permite confirmar tras baja o degradación", async () => {
  const db = await fixture();
  try {
    await db.query(
      "UPDATE usuario_empresa SET role='vendedor' WHERE id_usuario=$1",
      [actor],
    );
    await assert.rejects(
      assignLeadWithClient(db, session, input),
      /autoriz|Administrador|Jefe/,
    );
    await db.query(
      "UPDATE usuario_empresa SET role='administrador' WHERE id_usuario=$1",
      [actor],
    );
    await db.query("UPDATE profiles SET active=false WHERE id=$1", [actor]);
    await assert.rejects(
      assignLeadWithClient(db, session, input),
      /autoriz|Administrador|Jefe/,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM audit_log")).rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
});
