import { z } from 'zod';
import { ApiError, handleApiError, ok } from '@/lib/api-response';
import { CaptureError } from '@/lib/tirra-capture-domain';
import { readLimitedJson } from '@/lib/tirra-capture-preview';
import { requireShortcutDevice, shortcutSecret } from '@/lib/tirra-shortcuts-auth';
import { lockActiveDevice, verifyShortcutDraft } from '@/lib/tirra-shortcuts-core';
import { assertCustomerAccess } from '@/lib/customer-access';
import { withCompanyContext, clearReadQueryCache } from '@/lib/db';
import { appendCapturedNote } from '@/lib/tirra-capture-core';
import { localDateIso } from '@/lib/timezone';
import {isProspectShortcutDraft,verifyProspectShortcutDraft} from '@/lib/tirra-prospect-draft';
import {requireShortcutProspects} from '@/lib/tirra-shortcut-prospects';
import {confirmActionProposal} from '@/lib/supervisor-lab/action-proposals';
import {executeTirraAction} from '@/lib/supervisor-lab/action-execution';
export const runtime = 'nodejs';
const confirmation = z.object({ draft: z.string().max(20000), decision: z.literal('confirm') }).strict();
export async function POST(request: Request) {
  try {
    const { principal, session } = await requireShortcutDevice(request);
    const body = confirmation.safeParse(await readLimitedJson(request));
    if (!body.success) throw new ApiError(400, 'Falta confirmar el resumen sin modificarlo.');
    if(isProspectShortcutDraft(body.data.draft)){
      await requireShortcutProspects(session,principal);
      const draft=verifyProspectShortcutDraft(body.data.draft,principal,shortcutSecret());
      const result=await confirmActionProposal(session,draft.proposalId,{decision:'confirm'},async(proposal,decision,tx)=>{
        await lockActiveDevice(tx,principal);
        if(proposal.actionType!==draft.actionType)throw new ApiError(409,'La acción propuesta cambió.');
        return executeTirraAction(session,proposal,decision,tx);
      });
      clearReadQueryCache();const response=ok({result,message:result.message});response.headers.set('Cache-Control','private, no-store');return response;
    }
    const { sourceHash, ...input } = verifyShortcutDraft(body.data.draft, principal, shortcutSecret());
    await assertCustomerAccess(session, input.customerId);
    const result = await withCompanyContext(session.companyId, async tx => {
      await lockActiveDevice(tx, principal);
      return appendCapturedNote(tx, session, { ...input, decision: 'confirm' }, localDateIso(), { deviceId: principal.deviceId, sourceHash });
    });
    clearReadQueryCache();
    const response = ok({ result, message: `Observación guardada en ${result.customerName}.` });
    response.headers.set('Cache-Control', 'private, no-store'); return response;
  } catch (e) { return handleApiError(e instanceof CaptureError ? new ApiError(e.status, e.message) : e); }
}
