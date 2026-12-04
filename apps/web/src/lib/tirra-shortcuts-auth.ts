import 'server-only';
import { getDbPool } from '@/lib/db';
import { validateSessionIdentity, type AuthSession } from '@/lib/auth';
import { requireApiSession, requireSessionPermission } from '@/lib/route-auth';
import { ApiError } from '@/lib/api-response';
import { assertCapturePilot } from '@/lib/tirra-capture-access';
import { claimDeviceRequest } from '@/lib/tirra-shortcuts-core';
import { envValue } from '@/lib/env';

export function shortcutSecret() {
  const secret = envValue('STARLIM_SESSION_SECRET');
  if (!secret || secret.length < 24) throw new ApiError(503, 'La conexión directa todavía no está configurada.');
  return secret;
}
export async function requireShortcutOwner() {
  const existing = await requireApiSession([{ resource: 'clientes', action: 'editar' }]);
  const session = await validateSessionIdentity(existing);
  if (!session) throw new ApiError(401, 'Ingresá de nuevo al ERP.');
  assertCapturePilot(session);
  await requireSessionPermission(session, [{ resource: 'clientes', action: 'editar' }]);
  shortcutSecret();
  return session;
}
export async function requireShortcutDevice(request: Request) {
  if (request.headers.has('cookie') || request.headers.has('origin')) throw new ApiError(403, 'Este acceso es exclusivo para Atajos sin sesión de navegador.');
  const match = /^Bearer (tirra_[A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '');
  if (!match) throw new ApiError(401, 'Vinculá el iPhone antes de enviar una nota.');
  const client = await getDbPool().connect();
  let principal;
  try {
    await client.query('BEGIN');
    principal = await claimDeviceRequest(client, match[1]);
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; }
  finally { client.release(); }
  const seed: AuthSession = { ...principal, username: '', email: '', displayName: '', role: '', companyName: '', expiresAt: 0 };
  const session = await validateSessionIdentity(seed);
  if (!session) throw new ApiError(401, 'La cuenta vinculada ya no está activa.');
  assertCapturePilot(session);
  await requireSessionPermission(session, [{ resource: 'clientes', action: 'ver' }]);
  await requireSessionPermission(session, [{ resource: 'clientes', action: 'editar' }]);
  return { principal, session };
}
