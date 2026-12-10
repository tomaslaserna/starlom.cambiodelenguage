import "server-only";
import {prospectAssignmentSnapshotWithClient} from '@/lib/prospect-base';
import type { AuthSession } from "@/lib/auth";
import { ApiError } from "@/lib/api-response";
import { withCompanyContext } from "@/lib/db";
import { CaptureError } from "@/lib/tirra-capture-domain";
import {
  findAssignmentLeads,
  findAssignmentSellers,
  readAssignmentSeller,
} from "@/lib/prospect-assignment-core";
import { createActionProposal } from "@/lib/supervisor-lab/action-proposals";
import type { TirraProspectPayload } from "@/lib/supervisor-lab/action-proposal-domain";
function fail(error: unknown): never {
  if (error instanceof CaptureError)
    throw new ApiError(error.status, error.message);
  throw error;
}
export async function prospectAssignmentChoices(
  session: AuthSession,
  leadQuery: string,
  sellerQuery: string,
) {
  try {
    return await withCompanyContext(session.companyId, async (tx) => ({
      leads: await findAssignmentLeads(tx, session, leadQuery),
      sellers: await findAssignmentSellers(tx, session, sellerQuery),
    }));
  } catch (e) {
    return fail(e);
  }
}
export async function prepareProspectAssignment(
  session: AuthSession,
  requestText: string,
  leadQuery: string,
  sellerQuery: string,
) {
  const choices = await prospectAssignmentChoices(
    session,
    leadQuery,
    sellerQuery,
  );
  if (choices.leads.length !== 1 || choices.sellers.length !== 1)
    return { needsClarification: true, ...choices };
  const lead = choices.leads[0],
    seller = choices.sellers[0];
  const snapshot=await withCompanyContext(session.companyId,tx=>prospectAssignmentSnapshotWithClient(tx,session.companyId,'lead:'+lead.id));
  return {
    proposal: await createActionProposal(session, {
      actionType: "prospect_assign",
      transcript: requestText,
      payload: {
        expectedSourceFingerprint:snapshot.fingerprint,effectivePreviousSeller:snapshot.sellerName||lead.assignedSeller,expectedProspectOwnerId:snapshot.sellerId,
        leadId: lead.id,
        leadName: lead.name,
        expectedSeller: lead.assignedSeller,
        sellerId: seller.id,
        sellerName: seller.name,
      },
    }),
  };
}
export async function prepareProspectForSeller(
  session: AuthSession,
  requestText: string,
  payload: TirraProspectPayload,
  assignedTo: string,
) {
  if (!assignedTo.trim())
    return {
      proposal: await createActionProposal(session, {
        actionType: "prospect_create",
        transcript: requestText,
        payload,
      }),
    };
  try {
    const sellers = await withCompanyContext(session.companyId, (tx) =>
      findAssignmentSellers(tx, session, assignedTo),
    );
    if (sellers.length !== 1) return { needsClarification: true, sellers };
    const seller = await withCompanyContext(session.companyId, (tx) =>
      readAssignmentSeller(tx, session, sellers[0].id),
    );
    return {
      proposal: await createActionProposal(session, {
        actionType: "prospect_create",
        transcript: requestText,
        payload: {
          ...payload,
          assignedSellerId: seller.id,
          assignedSellerName: seller.name,
        },
      }),
    };
  } catch (e) {
    return fail(e);
  }
}
