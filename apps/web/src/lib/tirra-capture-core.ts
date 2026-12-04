import { createHash } from 'node:crypto';
import { CaptureError, parseCaptureConfirmation } from './tirra-capture-domain.ts';

type CaptureSql = { query: <T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };
export async function appendCapturedNote(tx: CaptureSql, session: { companyId: number; userId: string }, raw: unknown, date: string, source?: { deviceId: string; sourceHash: string }) {
  const input = parseCaptureConfirmation(raw);
  // Atajos can restart after a lost response and produce a fresh AI draft.
  // The same original input from the same link/client is one capture, even
  // when the second model response phrases the preference differently.
  if (source) {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`tirra-shortcut-source:${session.companyId}:${session.userId}:${source.deviceId}:${input.customerId}:${source.sourceHash}`]);
    const previous = await tx.query<{ new_data: { customerName: string } }>(
      "SELECT new_data FROM audit_log WHERE empresa_id=$1 AND actor_id=$2::uuid AND entity_id=$3 AND action='tirra.capture.confirmed' AND new_data ? 'shortcutSourceHash' AND new_data->>'shortcutDeviceId'=$4 AND new_data->>'shortcutSourceHash'=$5 LIMIT 1",
      [session.companyId, session.userId, input.customerId, source.deviceId, source.sourceHash]);
    if (previous.rows[0]) return { customerId: input.customerId, customerName: previous.rows[0].new_data.customerName, alreadySaved: true };
  }
  const hash = createHash('sha256').update(JSON.stringify([input.customerId,input.note])).digest('hex');
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`tirra-capture:${session.companyId}:${session.userId}:${input.captureId}`]);
  const prior = await tx.query<{ new_data: { payloadHash: string; customerName: string } }>(
    "SELECT new_data FROM audit_log WHERE empresa_id=$1 AND actor_id=$2::uuid AND action='tirra.capture.confirmed' AND new_data->>'captureId'=$3 LIMIT 1",
    [session.companyId,session.userId,input.captureId]);
  if (prior.rows[0]) {
    if (prior.rows[0].new_data.payloadHash !== hash) throw new CaptureError(409,'Esta captura ya fue guardada con otros datos. Iniciá una nueva.');
    return { customerId: input.customerId, customerName: prior.rows[0].new_data.customerName, alreadySaved: true };
  }
  const row = (await tx.query<{ display_name: string; notes: string | null }>('SELECT display_name,notes FROM clients WHERE empresa_id=$1 AND id=$2::uuid AND active=true FOR UPDATE',[session.companyId,input.customerId])).rows[0];
  if (!row) throw new CaptureError(404,'Cliente no disponible.');
  const previous = row.notes ?? '';
  const notes = [previous.trimEnd(),`[NOTA DE SERVICIO · LA TIRRA · ${date}]\n${input.note}`].filter(Boolean).join('\n\n');
  if (notes.length > 24000) throw new CaptureError(409,'La ficha ya tiene muchas observaciones. Revisalas antes de agregar otra.');
  await tx.query('UPDATE clients SET notes=$1,updated_at=now() WHERE empresa_id=$2 AND id=$3::uuid',[notes,session.companyId,input.customerId]);
  await tx.query(`INSERT INTO audit_log(actor_id,action,entity_table,entity_id,old_data,new_data,empresa_id) VALUES($1::uuid,'tirra.capture.confirmed','clients',$2,$3::jsonb,$4::jsonb,$5)`,
    [session.userId,input.customerId,JSON.stringify({notes:previous}),JSON.stringify({notes,captureId:input.captureId,payloadHash:hash,customerName:row.display_name,source:'Captura móvil revisada y confirmada por el usuario',...(source ? {shortcutDeviceId:source.deviceId,shortcutSourceHash:source.sourceHash} : {})}),session.companyId]);
  return { customerId: input.customerId, customerName: row.display_name, alreadySaved: false };
}
