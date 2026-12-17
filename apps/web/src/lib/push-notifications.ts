import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "@/lib/api-response";
import type { AuthSession } from "@/lib/auth";
import { envValue } from "@/lib/env";
import { withCompanyContext } from "@/lib/db";

export type PushPreferences = {
  collections: boolean;
  sales: boolean;
  calendar: boolean;
};

export type PushSubscriptionInput = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  preferences: PushPreferences;
};

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function receiptSecret() {
  const secret = envValue("VAPID_PRIVATE_KEY");
  if (!secret) throw new ApiError(503, "Las confirmaciones de notificaciones no están configuradas");
  return secret;
}

export function issuePushReceiptToken(companyId: number, deliveryId: string) {
  const signature = createHmac("sha256", receiptSecret())
    .update(`starlim:push-receipt:v1:${companyId}:${deliveryId}`)
    .digest("base64url");
  return `${companyId}.${signature}`;
}

export function verifyPushReceiptToken(companyId: number, deliveryId: string, token: string) {
  if (!Number.isSafeInteger(companyId) || companyId <= 0 || !UUID.test(deliveryId)) return false;
  const expected = issuePushReceiptToken(companyId, deliveryId);
  const left = Buffer.from(expected);
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function confirmPushReceipt(rawInput: unknown) {
  const input = rawInput && typeof rawInput === "object" ? rawInput as Record<string, unknown> : {};
  const deliveryId = String(input.deliveryId ?? "").trim();
  const receiptToken = String(input.receiptToken ?? "").trim();
  const companyId = Number(receiptToken.split(".", 1)[0]);
  if (!verifyPushReceiptToken(companyId, deliveryId, receiptToken))
    throw new ApiError(400, "La confirmación de notificación no es válida");
  const result = await withCompanyContext(companyId, (client) => client.query<{ id: string }>(`
    WITH received AS (
      UPDATE push_notification_deliveries
         SET device_received_at = COALESCE(device_received_at, now()), last_error = ''
       WHERE id = $1::uuid AND empresa_id = $2
       RETURNING id, subscription_id
    )
    UPDATE push_subscriptions subscription
       SET last_seen_at = now()
      FROM received
     WHERE subscription.id = received.subscription_id AND subscription.empresa_id = $2
    RETURNING received.id::text
  `, [deliveryId, companyId]));
  if (!result.rows[0]) throw new ApiError(404, "La notificación ya no está disponible");
  return result.rows[0];
}

function secureEndpoint(value: unknown) {
  const endpoint = String(value ?? "").trim();
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ApiError(400, "El endpoint de notificaciones no es válido");
  }
  if (url.protocol !== "https:" || endpoint.length > 2048) {
    throw new ApiError(400, "El endpoint de notificaciones debe ser seguro");
  }
  return endpoint;
}

function pushKey(value: unknown, minimum: number, maximum: number) {
  const key = String(value ?? "").trim();
  if (key.length < minimum || key.length > maximum || !BASE64URL.test(key)) {
    throw new ApiError(400, "Las claves de notificaciones no son válidas");
  }
  return key;
}

function preferences(value: unknown): PushPreferences {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const normalized = {
    collections: input.collections === true,
    sales: input.sales === true,
    calendar: input.calendar === true,
  };
  if (!normalized.collections && !normalized.sales && !normalized.calendar) {
    throw new ApiError(400, "Elegí al menos una preferencia de notificación");
  }
  return normalized;
}

function validatedSubscription(input: unknown): PushSubscriptionInput {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const keys = value.keys && typeof value.keys === "object" ? value.keys as Record<string, unknown> : {};
  return {
    endpoint: secureEndpoint(value.endpoint),
    keys: {
      p256dh: pushKey(keys.p256dh, 20, 512),
      auth: pushKey(keys.auth, 8, 256),
    },
    preferences: preferences(value.preferences),
  };
}

export function getPublicVapidKey() {
  const value = envValue("NEXT_PUBLIC_VAPID_PUBLIC_KEY") || envValue("VAPID_PUBLIC_KEY");
  if (!value) throw new ApiError(503, "Las notificaciones móviles todavía no están configuradas");
  return value;
}

export async function listPushSubscriptions(session: Pick<AuthSession, "companyId" | "userId">) {
  const result = await withCompanyContext(session.companyId, (client) => client.query<{
    endpoint: string;
    collections_enabled: boolean;
    sales_enabled: boolean;
    calendar_enabled: boolean;
    updated_at: string;
  }>(
    `
      SELECT endpoint, collections_enabled, sales_enabled, calendar_enabled, updated_at::text
      FROM push_subscriptions
      WHERE empresa_id = $1 AND user_id = $2::uuid
      ORDER BY updated_at DESC
    `,
    [session.companyId, session.userId],
  ));
  return result.rows.map((row) => ({
    endpoint: row.endpoint,
    collections: row.collections_enabled,
    sales: row.sales_enabled,
    calendar: row.calendar_enabled,
    updatedAt: row.updated_at,
  }));
}

export async function savePushSubscription(
  session: Pick<AuthSession, "companyId" | "userId">,
  rawInput: unknown,
  userAgent = "",
) {
  const input = validatedSubscription(rawInput);
  const result = await withCompanyContext(session.companyId, (client) => client.query<{ id: string }>(
    `
      INSERT INTO push_subscriptions (
        empresa_id, user_id, endpoint, p256dh, auth,
        collections_enabled, sales_enabled, calendar_enabled, user_agent
      ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (endpoint) DO UPDATE SET
        empresa_id = EXCLUDED.empresa_id,
        user_id = EXCLUDED.user_id,
        p256dh = EXCLUDED.p256dh,
        auth = EXCLUDED.auth,
        collections_enabled = EXCLUDED.collections_enabled,
        sales_enabled = EXCLUDED.sales_enabled,
        calendar_enabled = EXCLUDED.calendar_enabled,
        user_agent = EXCLUDED.user_agent,
        updated_at = now(),
        last_seen_at = now()
      RETURNING id::text
    `,
    [
      session.companyId,
      session.userId,
      input.endpoint,
      input.keys.p256dh,
      input.keys.auth,
      input.preferences.collections,
      input.preferences.sales,
      input.preferences.calendar,
      userAgent.slice(0, 500),
    ],
  ));
  return result.rows[0];
}

export async function updatePushPreferences(
  session: Pick<AuthSession, "companyId" | "userId">,
  rawInput: unknown,
) {
  const value = rawInput && typeof rawInput === "object" ? rawInput as Record<string, unknown> : {};
  const endpoint = secureEndpoint(value.endpoint);
  const selected = preferences(value);
  const result = await withCompanyContext(session.companyId, (client) => client.query<{ id: string }>(
    `
      UPDATE push_subscriptions
      SET collections_enabled = $4, sales_enabled = $5, calendar_enabled = $6, updated_at = now(), last_seen_at = now()
      WHERE empresa_id = $1 AND user_id = $2::uuid AND endpoint = $3
      RETURNING id::text
    `,
    [session.companyId, session.userId, endpoint, selected.collections, selected.sales, selected.calendar],
  ));
  if (!result.rows[0]) throw new ApiError(404, "El dispositivo no está registrado");
  return result.rows[0];
}

export async function deletePushSubscription(
  session: Pick<AuthSession, "companyId" | "userId">,
  rawEndpoint: unknown,
) {
  const endpoint = secureEndpoint(rawEndpoint);
  const result = await withCompanyContext(session.companyId, (client) => client.query<{ id: string }>(
    `
      DELETE FROM push_subscriptions
      WHERE empresa_id = $1 AND user_id = $2::uuid AND endpoint = $3
      RETURNING id::text
    `,
    [session.companyId, session.userId, endpoint],
  ));
  return Boolean(result.rows[0]);
}

