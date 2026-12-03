import { revalidatePath } from "next/cache";
import { ApiError, handleApiError, ok } from "@/lib/api-response";
import { requireApiSession } from "@/lib/route-auth";
import { parseTirraConfirmation } from "@/lib/supervisor-lab/action-proposal-domain";
import { executeTirraAction, TirraDuplicateConflict } from "@/lib/supervisor-lab/action-execution";
import {
  cancelActionProposal,
  confirmActionProposal,
  getActionProposal,
} from "@/lib/supervisor-lab/action-proposals";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const session = await requireApiSession();
    const { id } = await context.params;
    return ok({ proposal: await getActionProposal(session, id) });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const session = await requireApiSession();
    const { id } = await context.params;
    const raw = await request.text();
    if (raw.length > 1000) return Response.json({ ok: false, error: "Solicitud demasiado grande" }, { status: 413 });
    let body: unknown;
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      throw new ApiError(400, "El cuerpo de la solicitud no es JSON válido");
    }
    const confirmation = parseTirraConfirmation(body);
    const result = await confirmActionProposal(session, id, confirmation, (proposal, decision, client) =>
      executeTirraAction(session, proposal, decision, client));
    revalidatePath("/calendar");
    revalidatePath("/");
    revalidatePath("/crm/leads");
    revalidatePath("/sales-engine");
    return ok({ result });
  } catch (error) {
    if (error instanceof TirraDuplicateConflict) {
      return Response.json({ ok: false, error: error.message, duplicates: error.duplicates }, { status: 409 });
    }
    return handleApiError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const session = await requireApiSession();
    const { id } = await context.params;
    return ok({ proposal: await cancelActionProposal(session, id) });
  } catch (error) {
    return handleApiError(error);
  }
}

