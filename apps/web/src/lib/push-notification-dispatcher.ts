import * as webPush from "web-push";
import { withCompanyContext } from "@/lib/db";
import { envValue } from "@/lib/env";
import { isAdministrationPushCurrent, listDuePushEvents, type PushEvent } from "@/lib/push-notification-events";

type SubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };
type DispatchSummary = { events: number; subscriptions: number; sent: number; expired: number; failed: number; skipped: number };

function vapidConfiguration() {
  const publicKey = envValue("NEXT_PUBLIC_VAPID_PUBLIC_KEY") || envValue("VAPID_PUBLIC_KEY");
  const privateKey = envValue("VAPID_PRIVATE_KEY");
  const subject = envValue("VAPID_SUBJECT");
  if (!publicKey || !privateKey || !subject) throw new Error("Missing VAPID configuration");
  return { publicKey, privateKey, subject };
}

function statusCode(error: unknown) {
  if (!error || typeof error !== "object" || !("statusCode" in error)) return 0;
  return Number(error.statusCode) || 0;
}

async function subscriptionsForEvent(event: PushEvent) {
  const result = await withCompanyContext(event.companyId, (client) => client.query<SubscriptionRow>(
    `SELECT id::text, endpoint, p256dh, auth FROM push_subscriptions
     WHERE empresa_id = $1 AND user_id = $2::uuid
       AND (($3 = 'collections' AND collections_enabled = TRUE)
         OR ($3 = 'sales' AND sales_enabled = TRUE)
         OR ($3 = 'calendar' AND calendar_enabled = TRUE))
     ORDER BY created_at ASC`,
    [event.companyId, event.userId, event.category],
  ));
  return result.rows;
}

async function reserveDelivery(event: PushEvent, subscriptionId: string) {
  return withCompanyContext(event.companyId, async (client) => {
    const result = await client.query<{ id: string }>(
      `INSERT INTO push_notification_deliveries (subscription_id, empresa_id, user_id, event_key, category)
       VALUES ($1::uuid, $2, $3::uuid, $4, $5)
       ON CONFLICT (subscription_id, event_key) DO NOTHING
       RETURNING id::text`,
      [subscriptionId, event.companyId, event.userId, event.eventKey, event.category],
    );
    return result.rows[0]?.id ?? null;
  });
}

async function markDelivered(event: PushEvent, deliveryId: string) {
  await withCompanyContext(event.companyId, (client) => client.query(
    "UPDATE push_notification_deliveries SET delivered_at = now(), last_error = '' WHERE id = $1::uuid AND empresa_id = $2",
    [deliveryId, event.companyId],
  ));
}

async function releaseDelivery(event: PushEvent, deliveryId: string) {
  await withCompanyContext(event.companyId, (client) => client.query(
    "DELETE FROM push_notification_deliveries WHERE id = $1::uuid AND empresa_id = $2 AND delivered_at IS NULL",
    [deliveryId, event.companyId],
  ));
}

async function removeExpiredSubscription(event: PushEvent, subscriptionId: string) {
  await withCompanyContext(event.companyId, (client) => client.query(
    "DELETE FROM push_subscriptions WHERE id = $1::uuid AND empresa_id = $2 AND user_id = $3::uuid",
    [subscriptionId, event.companyId, event.userId],
  ));
}

export async function dispatchDuePushNotifications(now: Date = new Date()): Promise<DispatchSummary> {
  const config = vapidConfiguration();
  webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  const events = await listDuePushEvents(now);
  const summary: DispatchSummary = { events: events.length, subscriptions: 0, sent: 0, expired: 0, failed: 0, skipped: 0 };

  for (const event of events) {
    const subscriptions = await subscriptionsForEvent(event);
    summary.subscriptions += subscriptions.length;
    for (const subscription of subscriptions) {
      const deliveryId = await reserveDelivery(event, subscription.id);
      if (!deliveryId) { summary.skipped += 1; continue; }
      try {
        if (event.eventKey.startsWith("administration:") && !await isAdministrationPushCurrent(event, now)) {
          await releaseDelivery(event, deliveryId);
          summary.skipped += 1;
          continue;
        }
        // Preferences, device ownership and keys may change during reservation or source revalidation.
        const current = (await subscriptionsForEvent(event)).find(row => row.id === subscription.id);
        if (!current || current.endpoint !== subscription.endpoint || current.p256dh !== subscription.p256dh || current.auth !== subscription.auth) {
          await releaseDelivery(event, deliveryId);
          summary.skipped += 1;
          continue;
        }
        await webPush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          JSON.stringify({ eventKey: event.eventKey, title: event.title, body: event.body, href: event.href, category: event.category }),
          { TTL: 60 * 60, urgency: event.category === "collections" ? "normal" : "high" },
        );

      } catch (error) {
        const code = statusCode(error);
        if (code === 404 || code === 410) {
          await removeExpiredSubscription(event, subscription.id);
          summary.expired += 1;
        } else {
          await releaseDelivery(event, deliveryId);
          summary.failed += 1;
          console.error("[Starlim push] Delivery failed", { category: event.category, statusCode: code || undefined });
        }
        continue;
      }
      // The provider has accepted the delivery. Keep the reservation even if
      // recording that acknowledgement fails so retries cannot resend it.
      summary.sent += 1;
      try {
        await markDelivered(event, deliveryId);
      } catch {
        console.error("[Starlim push] Acknowledgement pending", { deliveryId });
      }
    }
  }
  return summary;
}

