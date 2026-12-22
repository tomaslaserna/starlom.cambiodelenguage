import { normalizeRole, type AuthSession } from "@/lib/auth";
import { ApiError } from "@/lib/api-response";
import { queryWithCompanyContext } from "@/lib/db";
import { CUSTOMERS_ALL_READ_PERMISSION, isFullAccessRole, sessionAllows } from "@/lib/route-auth";

// null means unrestricted; [] means no matching seller identity.
export async function customerAccessNames(session: AuthSession): Promise<string[] | null> {
  const role = normalizeRole(session.role);
  if (isFullAccessRole(role) || !["vendedor", "operador"].includes(role)) return null;
  if (await sessionAllows(session, [CUSTOMERS_ALL_READ_PERMISSION])) return null;
  return [...new Set([session.username, session.displayName]
    .filter((name): name is string => Boolean(name?.trim()))
    .map(name => name.trim().toUpperCase()))];
}

// null means unrestricted; [] means no assigned customers (never unrestricted).
export async function customerAccessIds(session: AuthSession): Promise<string[] | null> {
  const names = await customerAccessNames(session);
  if (names === null) return null;
  const result = await queryWithCompanyContext<{ id: string }>(session.companyId,
    `SELECT id::text FROM clients WHERE empresa_id = $1
       AND UPPER(BTRIM(COALESCE(assigned_seller, ''))) = ANY($2::text[])`,
    [session.companyId, names], { cache: false });
  return result.rows.map(row => row.id);
}

export async function filterCustomerAccess<T extends { id: string }>(session: AuthSession, customers: T[]): Promise<T[]> {
  const ids = await customerAccessIds(session);
  if (ids === null) return customers;
  const allowed = new Set(ids);
  return customers.filter(customer => allowed.has(customer.id));
}

// Cargar y corregir pedidos son operaciones internas: quien tiene el permiso
// operativo debe poder seleccionar el mismo universo de clientes en ambas
// pantallas, aunque la cartera comercial pertenezca a otro vendedor.
export async function orderFormClients<T extends { id: string }>(session: AuthSession, customers: T[]): Promise<T[]> {
  if (["vendedor", "operador"].includes(normalizeRole(session.role))) return customers;
  return filterCustomerAccess(session, customers);
}

export async function assertCustomerAccess(session: AuthSession, customerId: string) {
  const ids = await customerAccessIds(session);
  if (ids !== null && !ids.includes(customerId)) throw new ApiError(403, "Cliente fuera de tu cartera asignada");
}

export function quoteIsAccessible(quote: { clientId: string | null; sellerId: string | null; creatorProfileId?: string | null }, ids: string[] | null, userId: string) {
  if (ids === null) return true;
  return quote.sellerId === userId
    || quote.creatorProfileId === userId
    || Boolean(quote.clientId && ids.includes(quote.clientId));
}

export async function assertQuoteAccess(session: AuthSession, id: string) {
  const ids = await customerAccessIds(session);
  if (ids === null) return;
  const result = await queryWithCompanyContext<{ clientId: string | null; sellerId: string | null; creatorProfileId: string | null }>(session.companyId,
    `SELECT client_id::text AS "clientId", seller_id::text AS "sellerId",
            created_by_profile_id::text AS "creatorProfileId" FROM quotes
     WHERE empresa_id = $1 AND (id::text = $2 OR quote_number = $2) LIMIT 1`, [session.companyId, id]);
  const quote = result.rows[0];
  if (!quote || !quoteIsAccessible(quote, ids, session.userId)) throw new ApiError(403, "Presupuesto fuera de tu cartera asignada");
}

export async function customerSelfAssignment(session: AuthSession): Promise<string | null> {
  if (!["vendedor", "operador"].includes(normalizeRole(session.role))) return null;
  if (await sessionAllows(session, [CUSTOMERS_ALL_READ_PERMISSION])) return null;
  return session.displayName.trim() || session.username.trim();
}

export async function assignNewCustomer<T extends { assignedSeller: string }>(session: AuthSession, input: T): Promise<T> {
  const assignedSeller = await customerSelfAssignment(session);
  return assignedSeller ? { ...input, assignedSeller } : input;
}
