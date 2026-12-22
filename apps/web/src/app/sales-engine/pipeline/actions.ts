"use server";

import { revalidatePath } from "next/cache";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { requireApiSession } from "@/lib/route-auth";
import { discardPipelineLead, rejectPipelineQuote } from "@/lib/sales-pipeline";

type LossResult = { ok: true } | { ok: false; error: string };

async function closeAsLost(
  formData: FormData,
  idField: "leadId" | "quoteId",
  close: (session: AuthSession, id: string, reason: string) => Promise<void>,
): Promise<LossResult> {
  try {
    const session = await requireApiSession();
    const id = formData.get(idField);
    const reason = formData.get("reason");
    await close(session, typeof id === "string" ? id : "", typeof reason === "string" ? reason : "");
    revalidatePath("/sales-engine/pipeline");
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError) return { ok: false, error: error.message };
    console.error("No se pudo cerrar la oportunidad", error);
    return { ok: false, error: "No se pudo cerrar la oportunidad. Intentá nuevamente." };
  }
}

export async function closePipelineLeadAsLostAction(formData: FormData): Promise<LossResult> {
  return closeAsLost(formData, "leadId", (session, leadId, reason) =>
    discardPipelineLead(session, { leadId, reason }),
  );
}

export async function closePipelineQuoteAsLostAction(formData: FormData): Promise<LossResult> {
  return closeAsLost(formData, "quoteId", (session, quoteId, reason) =>
    rejectPipelineQuote(session, { quoteId, reason }),
  );
}
