import "server-only";
import {prospectAssignmentSnapshotWithClient} from '@/lib/prospect-base';
import type { AuthSession } from "@/lib/auth";
import { ApiError } from "@/lib/api-response";
import {
  CRM_READ_PERMISSION,
  requireSessionPermission,
} from "@/lib/route-auth";
import { withCompanyContext } from "@/lib/db";
import {
  assertAssignmentManager,
  findAssignmentLeads,
  findAssignmentSellers,
  readAssignmentSeller,
} from "@/lib/prospect-assignment-core";
import { createActionProposal } from "@/lib/supervisor-lab/action-proposals";
import {
  parseTirraActionPayload,
  type TirraProspectPayload,
} from "@/lib/supervisor-lab/action-proposal-domain";
import { signProspectShortcutDraft } from "@/lib/tirra-prospect-draft";
import type { ShortcutPrincipal } from "@/lib/tirra-shortcuts-core";
type Preview = {
  intent?: string;
  customerHint: string;
  note: string;
  sellerHint?: string;
  phone?: string;
  email?: string;
  locality?: string;
  businessSegment?: string;
  transcript: string;
  warnings: string[];
};
export async function requireShortcutProspects(
  session: AuthSession,
  p: ShortcutPrincipal,
) {
  if (!p.capabilities?.includes("prospects"))
    throw new ApiError(
      403,
      "Esta vinculación solo permite observaciones. Creá una nueva habilitando Crear y asignar prospectos.",
    );
  assertAssignmentManager(session);
  await requireSessionPermission(session, [CRM_READ_PERMISSION]);
}
export async function prepareShortcutProspect(
  session: AuthSession,
  p: ShortcutPrincipal,
  v: Preview,
  secret: string,
) {
  await requireShortcutProspects(session, p);
  if (!v.customerHint.trim() || !v.sellerHint?.trim())
    throw new ApiError(
      422,
      "Indicá el nombre del prospecto y el vendedor al que querés asignarlo.",
    );
  const sellers = await withCompanyContext(session.companyId, (tx) =>
    findAssignmentSellers(tx, session, v.sellerHint!),
  );
  if (sellers.length !== 1)
    throw new ApiError(
      422,
      sellers.length
        ? "Hay varios vendedores posibles: " +
          sellers.map((s) => s.name + " (" + s.username + ")").join(", ") +
          ". Repetí indicando el usuario preciso."
        : "No encontré un vendedor activo con ese nombre.",
    );
  const seller = await withCompanyContext(session.companyId, (tx) =>
    readAssignmentSeller(tx, session, sellers[0].id),
  );
  const choices: Record<string, { summary: string; draft: string }> = {};
  const warning = v.warnings.length
    ? "\nATENCIÓN: " +
      v.warnings.join(". ") +
      ". Si falta aclarar algo, cancelá."
    : "";
  if (v.intent === "prospect_create") {
    let payload: TirraProspectPayload;
    try {
      payload = parseTirraActionPayload("prospect_create", {
        name: v.customerHint,
        phone: v.phone ?? "",
        email: v.email ?? "",
        locality: v.locality ?? "",
        source: "Siri · LA TIRRA",
        notes: v.note,
        businessSegment: v.businessSegment ?? "",
        assignedSellerId: seller.id,
        assignedSellerName: seller.name,
      }) as TirraProspectPayload;
    } catch (e) {
      throw new ApiError(422, (e as Error).message);
    }
    const proposal = await createActionProposal(session, {
      actionType: "prospect_create",
      transcript: v.transcript,
      payload,
    });
    choices[payload.name + " → " + seller.name] = {
      summary: `Crear prospecto: ${payload.name}.\nTeléfono: ${payload.phone || "sin indicar"}. Localidad: ${payload.locality || "sin indicar"}.\nCorreo: ${payload.email || "sin indicar"}. Rubro: ${payload.businessSegment || "sin indicar"}.\nNotas: ${payload.notes || "sin notas"}.\nVendedor responsable: ${seller.name}.${warning}\n¿Confirmás crear y asignar el prospecto?`,
      draft: signProspectShortcutDraft(
        p,
        proposal.id,
        "prospect_create",
        secret,
      ),
    };
  } else {
    const leads = await withCompanyContext(session.companyId, (tx) =>
      findAssignmentLeads(tx, session, v.customerHint),
    );
    if (!leads.length)
      throw new ApiError(
        422,
        "No encontré un prospecto activo del CRM con ese nombre o teléfono. Indicá el nombre preciso o pedí crearlo.",
      );
    const labels = leads.map((l) =>
      [l.name, l.phone, l.locality].filter(Boolean).join(" · "),
    );
    if (
      new Set(labels.map((x) => x.toLocaleLowerCase("es"))).size !==
      labels.length
    )
      throw new ApiError(
        422,
        "Hay prospectos indistinguibles. Completá su teléfono o localidad antes de asignar por voz.",
      );
    for (const [index, l] of leads.entries()) {
      const snapshot=await withCompanyContext(session.companyId,tx=>prospectAssignmentSnapshotWithClient(tx,session.companyId,'lead:'+l.id));
      const proposal = await createActionProposal(session, {
        actionType: "prospect_assign",
        transcript: v.transcript,
        payload: {
          expectedSourceFingerprint:snapshot.fingerprint,effectivePreviousSeller:snapshot.sellerName||l.assignedSeller,expectedProspectOwnerId:snapshot.sellerId,
          leadId: l.id,
          leadName: l.name,
          expectedSeller: l.assignedSeller,
          sellerId: seller.id,
          sellerName: seller.name,
        },
      });
      choices[labels[index]] = {
        summary: `Prospecto: ${labels[index]}.\nResponsable actual: ${snapshot.sellerName || l.assignedSeller || "sin asignar"}.\nNuevo vendedor responsable: ${seller.name}.${warning}\n¿Confirmás asignar este prospecto?`,
        draft: signProspectShortcutDraft(
          p,
          proposal.id,
          "prospect_assign",
          secret,
        ),
      };
    }
  }
  return {
    choices,
    message: "Revisá el prospecto y el vendedor antes de confirmar.",
  };
}
