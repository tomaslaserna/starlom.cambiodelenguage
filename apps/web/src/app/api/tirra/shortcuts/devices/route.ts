import { z } from 'zod';
import { ApiError, handleApiError, ok } from '@/lib/api-response';
import { requireShortcutOwner } from '@/lib/tirra-shortcuts-auth';
import { CaptureError } from '@/lib/tirra-capture-domain';
import { createDevice, revokeDevice } from '@/lib/tirra-shortcuts-core';
import { readLimitedJson } from '@/lib/tirra-capture-preview';
import { queryWithCompanyContext, withCompanyContext } from '@/lib/db';
export const runtime = 'nodejs';
const command = z.discriminatedUnion('action', [z.object({ action: z.literal('create'), label: z.string().trim().min(2).max(80),enableProspects:z.boolean().optional().default(false) }).strict(), z.object({ action: z.literal('revoke'), id: z.string().uuid() }).strict()]);
export async function GET() {
  try {
    const session = await requireShortcutOwner();
    const result = await queryWithCompanyContext(session.companyId, 'SELECT id,label,expires_at AS "expiresAt",revoked_at AS "revokedAt",last_used_at AS "lastUsedAt",COALESCE(to_jsonb(d)->\'capabilities\',\'["customer_notes"]\'::jsonb) AS capabilities FROM app_private.tirra_shortcut_devices d WHERE empresa_id=$1 AND user_id=$2::uuid ORDER BY created_at DESC LIMIT 20', [session.companyId, session.userId], { cache: false });
    const response = ok({ devices: result.rows }); response.headers.set('Cache-Control', 'private, no-store'); return response;
  } catch (e) { return handleApiError(e); }
}
export async function POST(request: Request) {
  try {
    const session = await requireShortcutOwner();
    const parsed = command.safeParse(await readLimitedJson(request, 2000));
    if (!parsed.success) throw new ApiError(400, 'Revisá el nombre o el dispositivo a revocar.');
    const input = parsed.data;
    const result = await withCompanyContext(session.companyId, async tx => input.action === 'create' ? { device: await createDevice(tx, session, input.label,new Date(),input.enableProspects) } : { revoked: await revokeDevice(tx, session, input.id) });
    const response = ok(result); response.headers.set('Cache-Control', 'private, no-store'); return response;
  } catch (e) { return handleApiError(e instanceof CaptureError ? new ApiError(e.status, e.message) : e); }
}
