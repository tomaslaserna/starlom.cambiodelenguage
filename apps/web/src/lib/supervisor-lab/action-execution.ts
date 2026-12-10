import "server-only";

import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { createLeadWithClient, findLeadDuplicatesWithClient, type LeadDuplicate } from "@/lib/leads";
import { CRM_READ_PERMISSION, sessionAllows } from "@/lib/route-auth";
import { createTaskWithClient } from "@/lib/tasks";
import type { TirraConfirmation } from "@/lib/supervisor-lab/action-proposal-domain";
import {assignLeadWithClient,readAssignmentSeller} from '@/lib/prospect-assignment-core';
import {syncProspectAssignmentWithClient,prospectAssignmentSnapshotWithClient} from '@/lib/prospect-base';
import {CaptureError} from '@/lib/tirra-capture-domain';
import {
  RecoverableTirraActionError,
  type TirraActionProposal,
  type TirraActionResult,
} from "@/lib/supervisor-lab/action-proposals";

export class TirraDuplicateConflict extends RecoverableTirraActionError {
  duplicates: LeadDuplicate[];

  constructor(duplicates: LeadDuplicate[]) {
    super(409, "Encontramos prospectos parecidos. Revisalos antes de crear otro.");
    this.duplicates = duplicates;
  }
}

export async function executeTirraAction(
  session: AuthSession,
  proposal: TirraActionProposal,
  confirmation: TirraConfirmation,
  client: PoolClient,
): Promise<TirraActionResult> {
  if (proposal.actionType === "calendar_reminder") {
    const payload = proposal.payload as Extract<TirraActionProposal["payload"], { title: string }>;
    const recurrenceType = ({ none: "unica", daily: "diaria", weekly: "semanal", monthly: "mensual" } as const)[payload.recurrence.type];
    const task = await createTaskWithClient(session, {
      title: payload.title,
      description: payload.description,
      deadline: payload.deadline,
      assignedTo: payload.assignedTo,
      recurrenceType,
      recurrenceDayMonth: payload.recurrence.dayOfMonth,
      recurrenceDayWeek: payload.recurrence.dayOfWeek,
      recurrenceTime: payload.recurrence.time,
    }, client);
    return { id: task.id, href: "/calendar", message: "Recordatorio agendado" };
  }

  if (!(await sessionAllows(session, [CRM_READ_PERMISSION]))) {
    throw new ApiError(403, "No tenés permiso para crear prospectos");
  }
  if(proposal.actionType==='prospect_assign'){
    try{const payload=proposal.payload as Extract<TirraActionProposal['payload'],{leadId:string}>;await client.query('SELECT pg_advisory_xact_lock($1::bigint)',[9_871_000_000+session.companyId]);const snapshot=await prospectAssignmentSnapshotWithClient(client,session.companyId,`lead:${payload.leadId}`);if(snapshot.fingerprint!==payload.expectedSourceFingerprint)throw new ApiError(409,'El prospecto o sus fichas vinculadas cambiaron. Prepará otra propuesta.');const result=await assignLeadWithClient(client,session,payload);await syncProspectAssignmentWithClient(client,session,`lead:${payload.leadId}`,{id:payload.sellerId,name:payload.sellerName},payload.expectedProspectOwnerId??null);return result;}
    catch(e){if(e instanceof CaptureError || e instanceof ApiError)throw new RecoverableTirraActionError(e.status,e.message);throw e;}
  }
  const payload = proposal.payload as Extract<TirraActionProposal["payload"], { name: string }>;
  let assignedSeller:string|undefined;
  if(payload.assignedSellerId){
    try{const seller=await readAssignmentSeller(client,session,payload.assignedSellerId);if(seller.name!==payload.assignedSellerName)throw new CaptureError(409,'Los datos del vendedor cambiaron. Prepará otra propuesta.');assignedSeller=seller.name;}
    catch(e){if(e instanceof CaptureError || e instanceof ApiError)throw new RecoverableTirraActionError(e.status,e.message);throw e;}
  }
  await client.query('SELECT pg_advisory_xact_lock($1::bigint)',[9_871_000_000+session.companyId]);
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`crm-lead-create:${session.companyId}`]);
  const duplicates = await findLeadDuplicatesWithClient(session, payload, client);
  if (duplicates.length && confirmation.decision !== "confirm_duplicate") {
    throw new TirraDuplicateConflict(duplicates);
  }
  const lead = await createLeadWithClient(session, payload, client, assignedSeller);
  if(assignedSeller)await client.query(`INSERT INTO audit_log(actor_id,action,entity_table,entity_id,new_data,empresa_id) VALUES($1::uuid,'crm.lead.assigned','crm_leads',$2,$3::jsonb,$4)`,[session.userId,lead.id,JSON.stringify({assignedSeller,sellerId:payload.assignedSellerId,created:true}),session.companyId]);
  if(assignedSeller && payload.assignedSellerId){try{await syncProspectAssignmentWithClient(client,session,`lead:${lead.id}`,{id:payload.assignedSellerId,name:assignedSeller},null);}catch(e){if(e instanceof CaptureError || e instanceof ApiError)throw new RecoverableTirraActionError(e.status,e.message);throw e;}}
  return { id: lead.id, href: "/crm/leads", message: assignedSeller?`Prospecto creado y asignado a ${assignedSeller}`:"Prospecto creado" };
}

