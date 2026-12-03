import "server-only";

import type { PoolClient } from "pg";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { createLeadWithClient, findLeadDuplicatesWithClient, type LeadDuplicate } from "@/lib/leads";
import { CRM_READ_PERMISSION, sessionAllows } from "@/lib/route-auth";
import { createTaskWithClient } from "@/lib/tasks";
import type { TirraConfirmation } from "@/lib/supervisor-lab/action-proposal-domain";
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
  const payload = proposal.payload as Extract<TirraActionProposal["payload"], { name: string }>;
  const duplicates = await findLeadDuplicatesWithClient(session, payload, client);
  if (duplicates.length && confirmation.decision !== "confirm_duplicate") {
    throw new TirraDuplicateConflict(duplicates);
  }
  const lead = await createLeadWithClient(session, payload, client);
  return { id: lead.id, href: "/crm/leads", message: "Prospecto creado" };
}

