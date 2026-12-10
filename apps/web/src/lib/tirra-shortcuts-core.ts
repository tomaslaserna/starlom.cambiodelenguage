import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { CaptureError } from './tirra-capture-domain.ts';

type Sql = { query: <T extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: T[] }> };
type Owner = { userId: string; companyId: number };
export type ShortcutPrincipal = Owner & { deviceId: string; capabilities?:string[] };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function captureSourceHash(text: string, photo?: Uint8Array) {
  const normalized = text.normalize('NFKC').toLocaleLowerCase('es').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return hash(JSON.stringify([normalized, photo ? createHash('sha256').update(photo).digest('hex') : null]));
}
const invalid = () => new CaptureError(401, 'La vinculación del iPhone no es válida o venció. Volvé a vincularlo desde el ERP.');

export async function createDevice(tx: Sql, owner: Owner, label: string, now = new Date(),enableProspects=false) {
  const name = label.trim();
  if (name.length < 2 || name.length > 80) throw new CaptureError(400, 'Indicá un nombre de dispositivo de 2 a 80 caracteres.');
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`tirra-device:${owner.companyId}:${owner.userId}`]);
  const active = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app_private.tirra_shortcut_devices WHERE empresa_id=$1 AND user_id=$2::uuid AND revoked_at IS NULL AND expires_at>$3', [owner.companyId, owner.userId, now]);
  if (active.rows[0].n >= 2) throw new CaptureError(409, 'Revocá una vinculación anterior antes de crear otra.');
  const id = randomUUID(), token = `tirra_${randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(now.getTime() + 30 * 86400000);
  await tx.query('INSERT INTO app_private.tirra_shortcut_devices(id,empresa_id,user_id,label,token_hash,created_at,expires_at) VALUES($1::uuid,$2,$3::uuid,$4,$5,$6,$7)', [id, owner.companyId, owner.userId, name, hash(token), now, expiresAt]);
  const capabilities=enableProspects?['customer_notes','prospects']:['customer_notes'];
  if(enableProspects)await tx.query('UPDATE app_private.tirra_shortcut_devices SET capabilities=$2::text[] WHERE id=$1::uuid',[id,capabilities]);
  await tx.query("INSERT INTO audit_log(actor_id,action,entity_table,entity_id,new_data,empresa_id) VALUES($1::uuid,'tirra.shortcut.linked','tirra_shortcut_devices',$2,$3::jsonb,$4)", [owner.userId, id, JSON.stringify({ label: name, expiresAt,capabilities }), owner.companyId]);
  return { id, token, label: name, expiresAt: expiresAt.toISOString(),capabilities };
}

export async function revokeDevice(tx: Sql, owner: Owner, id: string, now = new Date()) {
  if (!z.string().uuid().safeParse(id).success) throw new CaptureError(400, 'Dispositivo inválido.');
  const result = await tx.query('UPDATE app_private.tirra_shortcut_devices SET revoked_at=$4 WHERE id=$1::uuid AND empresa_id=$2 AND user_id=$3::uuid AND revoked_at IS NULL RETURNING id', [id, owner.companyId, owner.userId, now]);
  if (!result.rows.length) return false;
  await tx.query("INSERT INTO audit_log(actor_id,action,entity_table,entity_id,new_data,empresa_id) VALUES($1::uuid,'tirra.shortcut.revoked','tirra_shortcut_devices',$2,$3::jsonb,$4)", [owner.userId, id, JSON.stringify({ revokedAt: now }), owner.companyId]);
  return true;
}

export async function claimDeviceRequest(tx: Sql, token: string, now = new Date()): Promise<ShortcutPrincipal> {
  if (!/^tirra_[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
  const r = await tx.query<{ id: string; user_id: string; empresa_id: string | number; window_start: Date | null; window_count: number; day_start: string | Date | null; day_count: number;capabilities?:string[] }>(
    `SELECT id,user_id,empresa_id,window_start,window_count,day_start,day_count,COALESCE(to_jsonb(d)->'capabilities','["customer_notes"]'::jsonb) AS capabilities FROM app_private.tirra_shortcut_devices d WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>$2 FOR UPDATE`, [hash(token), now]);
  const row = r.rows[0]; if (!row) throw invalid();
  const sameWindow = row.window_start && now.getTime() - new Date(row.window_start).getTime() < 60000;
  const day = now.toISOString().slice(0,10);
  const sameDay = row.day_start && new Date(row.day_start).toISOString().slice(0,10) === day;
  const count = sameWindow ? row.window_count + 1 : 1, dayCount = sameDay ? row.day_count + 1 : 1;
  if (count > 12 || dayCount > 240) throw new CaptureError(429, 'Demasiadas solicitudes desde este iPhone. Esperá antes de reintentar.');
  await tx.query('UPDATE app_private.tirra_shortcut_devices SET last_used_at=$2,window_start=$3,window_count=$4,day_start=$5::date,day_count=$6 WHERE id=$1::uuid', [row.id, now, sameWindow ? row.window_start : now, count, day, dayCount]);
  return { deviceId: row.id, userId: row.user_id, companyId: Number(row.empresa_id),capabilities:row.capabilities??['customer_notes'] };
}

export async function lockActiveDevice(tx: Sql, principal: ShortcutPrincipal, now = new Date()) {
  const r = await tx.query('SELECT id FROM app_private.tirra_shortcut_devices WHERE id=$1::uuid AND empresa_id=$2 AND user_id=$3::uuid AND revoked_at IS NULL AND expires_at>$4 FOR SHARE', [principal.deviceId, principal.companyId, principal.userId, now]);
  if (!r.rows.length) throw invalid();
}

const draftSchema = z.object({
  version: z.literal(1), userId: z.string().uuid(), companyId: z.number().int().positive(), deviceId: z.string().uuid(),
  captureId: z.string().uuid(), customerId: z.string().uuid(), note: z.string().trim().min(1).max(4000),
  warnings: z.array(z.string().max(300)).max(8), expiresAt: z.number().int(),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
function signature(payload: string, secret: string) {
  if (secret.length < 24) throw new Error('Shortcut signing secret unavailable');
  return createHmac('sha256', secret).update('starlim-shortcut-draft-v1:' + payload).digest('base64url');
}
export function signShortcutDraft(principal: ShortcutPrincipal, input: { customerId: string; note: string; warnings: string[]; sourceHash: string }, secret: string, now = new Date()) {
  const value = draftSchema.parse({userId:principal.userId,companyId:principal.companyId,deviceId:principal.deviceId, ...input, version: 1, captureId: randomUUID(), expiresAt: Math.floor(now.getTime()/1000) + 600 });
  const payload = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${payload}.${signature(payload, secret)}`;
}
type DraftReason = 'DRAFT_FORMAT_QUOTED' | 'DRAFT_FORMAT_OBJECT' | 'DRAFT_FORMAT_ARRAY' | 'DRAFT_FORMAT_WHITESPACE' | 'DRAFT_FORMAT' | 'DRAFT_SIGNATURE' | 'DRAFT_BINDING' | 'DRAFT_EXPIRED' | 'DRAFT_SCHEMA';
class ShortcutDraftError extends CaptureError {
  reason: DraftReason;
  constructor(reason: DraftReason, message: string) {
    super(400, `${message} [${reason}]`); this.reason = reason;
  }
}
export function verifyShortcutDraft(token: string, principal: ShortcutPrincipal, secret: string, now = new Date()) {
  try {
    if (typeof token !== 'string' || token.length > 20000) throw new ShortcutDraftError('DRAFT_FORMAT', 'No llegó el código de confirmación como texto.');
    if (!token.length) throw new ShortcutDraftError('DRAFT_FORMAT', 'El campo draft llegó vacío. Revisá la variable de Obtener valor de draft en la llamada final.');
    const start = token.trimStart()[0];
    if (start === '"') throw new ShortcutDraftError('DRAFT_FORMAT_QUOTED', 'El atajo envió el código entre comillas adicionales.');
    if (start === '{') throw new ShortcutDraftError('DRAFT_FORMAT_OBJECT', 'El atajo envió un diccionario completo en lugar del valor draft.');
    if (start === '[') throw new ShortcutDraftError('DRAFT_FORMAT_ARRAY', 'El atajo envió una lista en lugar de un único código draft.');
    if (/\s/u.test(token)) throw new ShortcutDraftError('DRAFT_FORMAT_WHITESPACE', 'El código llegó con espacios o saltos de línea adicionales.');
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) {
      const blocks = token.split('.');
      throw new ShortcutDraftError('DRAFT_FORMAT', `El código llegó incompleto o con otro formato (caracteres: ${token.length}; bloques: ${blocks.length}; firma: ${blocks.length === 2 ? blocks[1].length : 0}). Revisá la variable draft.`);
    }
    const [payload, sig] = token.split('.');
    const expected = Buffer.from(signature(payload, secret)), actual = Buffer.from(sig);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new ShortcutDraftError('DRAFT_SIGNATURE', 'La firma del código no coincide. Prepará un resumen nuevo desde el inicio del atajo.');
    const value = draftSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    if (value.userId !== principal.userId || value.companyId !== principal.companyId || value.deviceId !== principal.deviceId) throw new ShortcutDraftError('DRAFT_BINDING', 'La preparación y la confirmación usan vinculaciones distintas. Actualizá Authorization en las dos llamadas con la misma clave.');
    if (value.expiresAt <= Math.floor(now.getTime()/1000)) throw new ShortcutDraftError('DRAFT_EXPIRED', 'Pasaron los diez minutos de validez del resumen. Ejecutá todo el atajo nuevamente.');
    return { captureId: value.captureId, customerId: value.customerId, note: value.note, sourceHash: value.sourceHash };
  } catch (error) {
    if (error instanceof ShortcutDraftError) throw error;
    throw new ShortcutDraftError('DRAFT_SCHEMA', 'La estructura del resumen no es compatible. Prepará un resumen nuevo.');
  }
}
