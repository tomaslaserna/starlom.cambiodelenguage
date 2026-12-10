import { z } from "zod";
import { CaptureError } from "./tirra-capture-domain.ts";
type Sql = {
  query: <T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => Promise<{ rows: T[] }>;
};
type Principal = { companyId: number; userId: string; role: string };
export type AssignmentSeller = { id: string; name: string; username: string };
export type AssignmentLead = {
  id: string;
  name: string;
  phone: string;
  locality: string;
  assignedSeller: string;
};
const identity =
  "COALESCE(NULLIF(btrim(p.full_name),''),NULLIF(btrim(p.username),''),p.email)";
const salesRoles =
  "('administrador','jefe','vendedor','operador','Admin','Jefe','Jefe1','Empleado','Empleado_1','Empleado_2')";
const sellerFrom = `FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario=p.id AND ue.empresa_id=$1 AND ue.activo=true JOIN empresas e ON e.id=ue.empresa_id AND e.activa=true WHERE p.active=true AND ${identity} IS NOT NULL AND length(${identity})>0 AND COALESCE(ue.role::text,p.role::text) IN ${salesRoles}`;
function pattern(value: string) {
  const s = value.trim();
  if (s.length < 2 || s.length > 160)
    throw new CaptureError(400, "Indicá un nombre de 2 a 160 caracteres.");
  return "%" + s.replace(/[\\%_]/g, "\\$&") + "%";
}
export function assertAssignmentManager(session: { role: string }) {
  if (
    !["administrador", "jefe", "Admin", "Jefe", "Jefe1"].includes(session.role)
  )
    throw new CaptureError(
      403,
      "Solo Administrador o Jefe puede asignar prospectos a un vendedor.",
    );
}
async function assertCurrentManager(tx: Sql, session: Principal) {
  assertAssignmentManager(session);
  const actor = await tx.query(
    `SELECT p.id FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario=p.id AND ue.empresa_id=$1 AND ue.activo=true JOIN empresas e ON e.id=ue.empresa_id AND e.activa=true WHERE p.id=$2::uuid AND p.active=true AND COALESCE(ue.role::text,p.role::text) IN ('administrador','jefe','Admin','Jefe','Jefe1') FOR SHARE OF p,ue`,
    [session.companyId, session.userId],
  );
  if (!actor.rows.length)
    throw new CaptureError(
      403,
      "Tu cuenta ya no tiene autorización de Administrador/Jefe en esta empresa.",
    );
}
export async function findAssignmentSellers(
  tx: Sql,
  session: Principal,
  query: string,
): Promise<AssignmentSeller[]> {
  await assertCurrentManager(tx, session);
  return (
    await tx.query<AssignmentSeller>(
      `SELECT p.id::text,${identity} AS name,COALESCE(p.username,'') AS username ${sellerFrom} AND (${identity} ILIKE $2 OR p.username ILIKE $2 OR p.email ILIKE $2) ORDER BY name,p.id LIMIT 8`,
      [session.companyId, pattern(query)],
    )
  ).rows;
}
export async function readAssignmentSeller(
  tx: Sql,
  session: Principal,
  id: string,
): Promise<AssignmentSeller> {
  await assertCurrentManager(tx, session);
  if (!z.string().uuid().safeParse(id).success)
    throw new CaptureError(400, "Vendedor inválido.");
  const row = (
    await tx.query<AssignmentSeller>(
      `SELECT p.id::text,${identity} AS name,COALESCE(p.username,'') AS username ${sellerFrom} AND p.id=$2::uuid FOR SHARE OF p,ue`,
      [session.companyId, id],
    )
  ).rows[0];
  if (!row)
    throw new CaptureError(
      409,
      "El vendedor ya no está activo en esta empresa.",
    );
  await assertUniqueProspectSellerAlias(tx,session.companyId,id,row.name);
  return row;
}
export async function assertUniqueProspectSellerAlias(tx:Sql,companyId:number,sellerId:string,name:string) {
  const others = await tx.query<{
    full_name: string | null;
    username: string | null;
    email: string | null;
  }>(
    `SELECT p.full_name,p.username,p.email FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario=p.id AND ue.empresa_id=$1 AND ue.activo=true WHERE p.active=true AND p.id<>$2::uuid`,
    [companyId, sellerId],
  );
  const key = name.trim().toUpperCase();
  const collides = others.rows.some((p) =>
    [p.username || p.email, p.full_name || p.username || p.email]
      .filter((s): s is string => Boolean(s?.trim()))
      .flatMap((s) => [
        s.trim().toUpperCase(),
        s.trim().split(/\s+/)[0].toUpperCase(),
      ])
      .includes(key),
  );
  if (collides)
    throw new CaptureError(
      409,
      "El nombre de cartera coincide con un alias de otro usuario. Diferenciá los nombres antes de asignar.",
    );
}

export async function findAssignmentLeads(
  tx: Sql,
  session: Principal,
  query: string,
): Promise<AssignmentLead[]> {
  await assertCurrentManager(tx, session);
  return (
    await tx.query<AssignmentLead>(
      `SELECT id::text,name,COALESCE(phone,'') AS phone,COALESCE(locality,'') AS locality,COALESCE(assigned_seller,'') AS "assignedSeller" FROM crm_leads WHERE empresa_id=$1 AND stage IN ('nuevo','contactado','interesado') AND converted_client_id IS NULL AND (name ILIKE $2 OR phone ILIKE $2) ORDER BY name,id LIMIT 8`,
      [session.companyId, pattern(query)],
    )
  ).rows;
}
export async function assignLeadWithClient(
  tx: Sql,
  session: Principal,
  input: {
    leadId: string;
    leadName: string;
    expectedSeller: string;
    sellerId: string;
    sellerName: string;
  },
) {
  assertAssignmentManager(session);
  if (!z.string().uuid().safeParse(input.leadId).success)
    throw new CaptureError(400, "Prospecto inválido.");
  await tx.query('SELECT pg_advisory_xact_lock($1::bigint)',[9_871_000_000+session.companyId]);
  const seller = await readAssignmentSeller(tx, session, input.sellerId);
  if (seller.name !== input.sellerName)
    throw new CaptureError(
      409,
      "Los datos del vendedor cambiaron. Prepará otra confirmación.",
    );
  const lead = (
    await tx.query<{
      name: string;
      assigned_seller: string;
      stage: string;
      converted_client_id: string | null;
    }>(
      `SELECT name,COALESCE(assigned_seller,'') AS assigned_seller,stage,converted_client_id FROM crm_leads WHERE empresa_id=$1 AND id=$2::uuid FOR UPDATE`,
      [session.companyId, input.leadId],
    )
  ).rows[0];
  if (
    !lead ||
    !["nuevo", "contactado", "interesado"].includes(lead.stage) ||
    lead.converted_client_id
  )
    throw new CaptureError(409, "El prospecto no está activo en esta empresa.");
  if (lead.name !== input.leadName)
    throw new CaptureError(
      409,
      "Los datos del prospecto cambiaron. Prepará otra confirmación.",
    );
  if (lead.assigned_seller === seller.name)
    return {
      id: input.leadId,
      href: "/crm/leads",
      message: `${lead.name} ya está asignado a ${seller.name}`,
      alreadyAssigned: true,
    };
  if (lead.assigned_seller !== input.expectedSeller)
    throw new CaptureError(
      409,
      "El responsable cambió desde que se preparó el resumen. Revisá la asignación actual.",
    );
  await tx.query(
    "UPDATE crm_leads SET assigned_seller=$1,updated_at=now() WHERE empresa_id=$2 AND id=$3::uuid",
    [seller.name, session.companyId, input.leadId],
  );
  await tx.query(
    `INSERT INTO audit_log(actor_id,action,entity_table,entity_id,old_data,new_data,empresa_id) VALUES($1::uuid,'crm.lead.assigned','crm_leads',$2,$3::jsonb,$4::jsonb,$5)`,
    [
      session.userId,
      input.leadId,
      JSON.stringify({ assignedSeller: lead.assigned_seller }),
      JSON.stringify({
        assignedSeller: seller.name,
        sellerId: seller.id,
        leadName: lead.name,
      }),
      session.companyId,
    ],
  );
  return {
    id: input.leadId,
    href: "/crm/leads",
    message: `${lead.name} asignado a ${seller.name}`,
    alreadyAssigned: false,
  };
}
