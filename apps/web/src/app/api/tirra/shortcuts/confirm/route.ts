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
export const runtime = 'nodejs';
const confirmation = z.object({ draft: z.string().max(20000), decision: z.literal('confirm') }).strict();
export async function POST(request: Request) {
  try {
    const { principal, session } = await requireShortcutDevice(request);
    const body = confirmation.safeParse(await readLimitedJson(request));
    if (!body.success) throw new ApiError(400, 'Falta confirmar el resumen sin modificarlo.');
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
