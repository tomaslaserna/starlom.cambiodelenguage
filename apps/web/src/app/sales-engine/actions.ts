"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { ApiError } from "@/lib/api-response";
import { CRM_READ_PERMISSION, QUOTES_CANCEL_PERMISSION, requireApiSession, requireSessionPermission } from "@/lib/route-auth";
import { createLead } from "@/lib/leads";
import { leadInputFromBody } from "@/lib/leads-domain";
import { localDateIso } from "@/lib/timezone";
import {
  excludeProspect,
  markProspectContacted,
  transferProspect,
  updateProspectNotes,
  type ProspectExclusionReason,
} from "@/lib/prospect-base";
import {
  completeSalesMission,
  dismissCustomerRecontact,
  dismissQuoteRecontact,
  type CustomerRecontactDismissalReason,
  type SalesMissionKind,
} from "@/lib/sales-missions";

const MISSION_KINDS = new Set<SalesMissionKind>(["lead", "cliente", "presupuesto", "lista"]);
const DISMISSAL_REASONS = new Set<CustomerRecontactDismissalReason>(["already_customer", "service_rejected"]);
const PROSPECT_EXCLUSION_REASONS = new Set<ProspectExclusionReason>(["already_customer", "service_rejected"]);

export async function createSalesEngineProspectAction(formData: FormData): Promise<{ error?: string; id?: string }> {
  try {
    const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
    const input = leadInputFromBody(Object.fromEntries(formData.entries()));
    if (input.nextFollowup && input.nextFollowup <= localDateIso()) {
      throw new ApiError(400, "El próximo contacto debe ser una fecha futura");
    }
    const lead = await createLead(session, input);
    revalidatePath("/sales-engine");
    revalidatePath("/crm/leads");
    revalidatePath("/supervisor-lab");
    return { id: lead.id };
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    console.error("No se pudo crear el prospecto desde Motor de ventas", error);
    return { error: "No se pudo guardar el prospecto. Revisá la conexión e intentá nuevamente." };
  }
}

export async function completeSalesMissionAction(formData: FormData): Promise<{ error?: string }> {
  try {
    const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
    if (formData.get("completed") !== "yes") throw new ApiError(400, "Marcá la misión como realizada");
    const kind = String(formData.get("kind") ?? "") as SalesMissionKind;
    if (!MISSION_KINDS.has(kind)) throw new ApiError(400, "Tipo de misión inválido");
    await completeSalesMission(session, {
      missionKey: String(formData.get("missionKey") ?? ""),
      kind,
      entityId: String(formData.get("entityId") ?? ""),
      nextFollowupOn: String(formData.get("nextFollowupOn") ?? ""),
      notes: String(formData.get("notes") ?? ""),
    });
    revalidatePath("/sales-engine");
    (await cookies()).set(`starlim-sound-${session.companyId}-${session.userId}`, "mission", { path: "/", sameSite: "lax", maxAge: 30 });
    return {};
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    console.error("No se pudo reprogramar la misión", error);
    return { error: "No se pudo guardar el recontacto. Intentá nuevamente." };
  }
}

export async function dismissCustomerRecontactAction(formData: FormData): Promise<{ error?: string }> {
  try {
    const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
    const reason = String(formData.get("reason") ?? "") as CustomerRecontactDismissalReason;
    if (!DISMISSAL_REASONS.has(reason)) throw new ApiError(400, "Tipo de eliminación inválido");
    await dismissCustomerRecontact(session, {
      missionKey: String(formData.get("missionKey") ?? ""),
      customerId: String(formData.get("customerId") ?? ""),
      reason,
    });
    revalidatePath("/sales-engine");
    (await cookies()).set(`starlim-sound-${session.companyId}-${session.userId}`, "mission", { path: "/", sameSite: "lax", maxAge: 30 });
    return {};
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    console.error("No se pudo eliminar el recontacto", error);
    return { error: "No se pudo eliminar el recontacto. Intentá nuevamente." };
  }
}

export async function dismissQuoteRecontactAction(formData: FormData): Promise<{ error?: string }> {
  try {
    const session = await requireApiSession([CRM_READ_PERMISSION]);
    await requireSessionPermission(session, [QUOTES_CANCEL_PERMISSION]);
    await dismissQuoteRecontact(session, {
      missionKey: String(formData.get("missionKey") ?? ""),
      quoteId: String(formData.get("entityId") ?? ""),
    });
    revalidatePath("/sales-engine");
    (await cookies()).set(`starlim-sound-${session.companyId}-${session.userId}`, "mission", { path: "/", sameSite: "lax", maxAge: 30 });
    return {};
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    console.error("No se pudo rechazar el presupuesto", error);
    return { error: "No se pudo rechazar el presupuesto. Intentá nuevamente." };
  }
}

export async function markProspectContactedAction(_state: { error?: string }, formData: FormData) {
  try {
    const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
    if (formData.get("contacted") !== "yes") throw new ApiError(400, "Marcá el prospecto como contactado");
    await markProspectContacted(session, String(formData.get("prospectKey") ?? ""));
    revalidatePath("/sales-engine");
    return {};
  } catch (error) {
    if (error instanceof ApiError) return { error: error.message };
    throw error;
  }
}

export async function updateProspectNotesAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
  await updateProspectNotes(
    session,
    String(formData.get("prospectKey") ?? ""),
    String(formData.get("notes") ?? ""),
  );
  revalidatePath("/sales-engine");
}

export async function excludeProspectAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
  const reason = String(formData.get("reason") ?? "") as ProspectExclusionReason;
  if (!PROSPECT_EXCLUSION_REASONS.has(reason)) throw new ApiError(400, "Motivo de exclusión inválido");
  await excludeProspect(
    session,
    String(formData.get("prospectKey") ?? ""),
    reason,
    String(formData.get("notes") ?? ""),
  );
  revalidatePath("/sales-engine");
}

export async function transferProspectAction(formData: FormData) {
  const session = await requireApiSession([{ resource: "crm", action: "ver" }]);
  await transferProspect(
    session,
    String(formData.get("prospectKey") ?? ""),
    String(formData.get("sellerId") ?? ""),
  );
  revalidatePath("/sales-engine");
}
