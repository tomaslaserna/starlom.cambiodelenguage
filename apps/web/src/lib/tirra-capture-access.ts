import 'server-only';
import type { AuthSession } from '@/lib/auth';
import { ApiError } from '@/lib/api-response';
import { queryWithCompanyContext } from '@/lib/db';
import { customerAccessIds } from '@/lib/customer-access';
import { isCapturePilot } from '@/lib/tirra-capture-domain';

export function assertCapturePilot(session: AuthSession) {
  if (!isCapturePilot(session)) throw new ApiError(403,'Este acceso está en prueba personal y todavía no está habilitado para el equipo.');
}
export async function searchCaptureCustomers(session: AuthSession, search: string, includeIdentity = false) {
  const value = search.trim();
  if (value.length < 2 || value.length > 160) return [];
  const allowed = await customerAccessIds(session);
  const pattern = `%${value.replace(/[\\%_]/g,'\\$&')}%`;
  const result = await queryWithCompanyContext<{ id: string; name: string; legalName: string; address?: string; taxId?: string }>(session.companyId,
    `SELECT id::text,display_name AS name,COALESCE(legal_name,'') AS "legalName"${includeIdentity ? ",COALESCE(address,'') AS address,COALESCE(tax_id,'') AS \"taxId\"" : ''} FROM clients WHERE empresa_id=$1 AND active=true AND (display_name ILIKE $2 OR legal_name ILIKE $2) AND ($3::uuid[] IS NULL OR id=ANY($3::uuid[])) ORDER BY display_name,id LIMIT 8`,
    [session.companyId,pattern,allowed],{cache:false});
  return result.rows;
}
