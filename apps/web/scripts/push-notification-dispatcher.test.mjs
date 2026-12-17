import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const event = {
  eventKey: "collections:2026-12-02",
  companyId: 1,
  userId: "00000000-0000-4000-8000-000000000001",
  category: "collections",
  title: "Cobros pendientes",
  body: "Tenés cobranzas para revisar hoy en Starlim.",
  href: "/payments/accounts",
};

function compile(path, aliases) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", output)((specifier) => aliases[specifier] ?? require(specifier), compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

function loadDispatcher({ reservations = [true], send = async () => undefined, notificationEvent = event, failAcknowledgement = false } = {}) {
  const queries = [];
  const sent = [];
  let reservationIndex = 0;
  const subscription = {
    id: "10000000-0000-4000-8000-000000000001",
    endpoint: "https://push.example/device",
    p256dh: "p".repeat(65),
    auth: "a".repeat(16),
  };
  const webPush = {
    setVapidDetails: () => undefined,
    sendNotification: async (target, payload) => {
      sent.push({ target, payload: JSON.parse(payload) });
      return send(target, payload);
    },
  };
  const dispatcher = compile("../src/lib/push-notification-dispatcher.ts", {
    "web-push": webPush,
    "@/lib/env": { envValue: (key) => ({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "public", VAPID_PRIVATE_KEY: "private", VAPID_SUBJECT: "mailto:admin@starlim.com.ar" })[key] },
    "@/lib/api-response": { ApiError: class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } } },
    "@/lib/push-notifications": { issuePushReceiptToken: (companyId, deliveryId) => `${companyId}.${"s".repeat(43)}-${deliveryId.slice(0, 0)}` },
    "@/lib/push-notification-events": { listDuePushEvents: async () => [notificationEvent] },
    "@/lib/db": {
      withCompanyContext: async (_companyId, callback) => callback({
        query: async (sql, params) => {
          queries.push({ sql, params });
          if (failAcknowledgement && /SET delivered_at = COALESCE/i.test(sql)) throw new Error("database unavailable");
          if (/FROM push_subscriptions/i.test(sql)) return { rows: [subscription] };
          if (/INSERT INTO push_notification_deliveries/i.test(sql)) {
            const reserved = reservations[reservationIndex++] ?? false;
            return { rows: reserved ? [{ id: "delivery-id" }] : [] };
          }
          return { rows: [] };
        },
      }),
    },
  });
  return { dispatcher, queries, sent };
}

test("dispatcher reserves each event before sending and skips duplicate reservations", async () => {
  const first = loadDispatcher({ reservations: [true] });
  const firstResult = await first.dispatcher.dispatchDuePushNotifications(new Date("2026-12-02T12:03:00Z"));
  assert.deepEqual(firstResult, { events: 1, subscriptions: 1, sent: 1, expired: 0, failed: 0, skipped: 0 });
  assert.equal(first.sent.length, 1);
  assert.deepEqual(first.sent[0].payload, {
    eventKey: event.eventKey,
    title: event.title, body: event.body, href: event.href, category: event.category,
    deliveryId: "delivery-id",
    receiptToken: first.sent[0].payload.receiptToken,
  });
  assert.match(first.sent[0].payload.receiptToken, /^1\.[A-Za-z0-9_-]{40,}$/);
  assert.match(first.queries[1].sql, /ON CONFLICT \(subscription_id, event_key\) DO UPDATE/i);
  assert.ok(first.queries.some((query) => /SET delivered_at = COALESCE\(delivered_at, now\(\)\)/i.test(query.sql)));

  const duplicate = loadDispatcher({ reservations: [false] });
  const duplicateResult = await duplicate.dispatcher.dispatchDuePushNotifications(new Date("2026-12-02T12:03:00Z"));
  assert.equal(duplicate.sent.length, 0);
  assert.equal(duplicateResult.skipped, 1);
});

test("an accepted push without a device receipt becomes eligible for one controlled retry", async () => {
  const delivery = loadDispatcher({ reservations: [true] });
  await delivery.dispatcher.dispatchDuePushNotifications(new Date("2026-12-02T12:08:00Z"));

  const reservation = delivery.queries.find((query) => /INSERT INTO push_notification_deliveries/i.test(query.sql));
  assert.match(reservation.sql, /ON CONFLICT[\s\S]*DO UPDATE/i);
  assert.match(reservation.sql, /device_received_at IS NULL/i);
  assert.match(reservation.sql, /send_attempts < 2/i);
  assert.match(reservation.sql, /interval '5 minutes'/i);
});

test("a notification test targets only the signed-in device and uses the receipted delivery path", async () => {
  const result = loadDispatcher();
  await result.dispatcher.sendTestPushNotification({
    companyId: 1,
    userId: event.userId,
    endpoint: "https://push.example/device",
  });

  assert.equal(result.sent.length, 1);
  assert.equal(result.sent[0].payload.title, "Prueba de notificaciones");
  assert.equal(result.sent[0].payload.deliveryId, "delivery-id");
  assert.match(result.sent[0].payload.receiptToken, /^1\./);
  const deviceLookup = result.queries.find((query) => /endpoint = \$3/i.test(query.sql));
  assert.deepEqual(deviceLookup.params, [1, event.userId, "https://push.example/device"]);
});

test("a provider-accepted test push is not released when only acknowledgement persistence fails", async () => {
  const result = loadDispatcher({ failAcknowledgement: true });
  const originalError = console.error;
  console.error = () => undefined;
  await result.dispatcher.sendTestPushNotification({
    companyId: 1,
    userId: event.userId,
    endpoint: "https://push.example/device",
  }).finally(() => { console.error = originalError; });

  assert.equal(result.sent.length, 1);
  assert.equal(result.queries.some((query) => /DELETE FROM push_notification_deliveries/i.test(query.sql)), false);
});

test("dispatcher filters commercial followups through the sales preference", async () => {
  const salesEvent = { ...event, eventKey: "sales:lead:1:2026-12-09", category: "sales", href: "/sales-engine" };
  const result = loadDispatcher({ notificationEvent: salesEvent });
  await result.dispatcher.dispatchDuePushNotifications(new Date("2026-12-09T12:03:00Z"));
  assert.match(result.queries[0].sql, /sales_enabled = TRUE/i);
  assert.equal(result.queries[0].params[2], "sales");
});

test("expired subscriptions are deleted while transient failures release the reservation", async () => {
  const expiredError = Object.assign(new Error("gone"), { statusCode: 410 });
  const expired = loadDispatcher({ send: async () => { throw expiredError; } });
  const expiredResult = await expired.dispatcher.dispatchDuePushNotifications();
  assert.equal(expiredResult.expired, 1);
  assert.ok(expired.queries.some((query) => /DELETE FROM push_subscriptions/i.test(query.sql)));

  const transient = loadDispatcher({ send: async () => { throw new Error("timeout"); } });
  const originalError = console.error;
  console.error = () => undefined;
  const transientResult = await transient.dispatcher.dispatchDuePushNotifications().finally(() => { console.error = originalError; });
  assert.equal(transientResult.failed, 1);
  assert.ok(transient.queries.some((query) => /DELETE FROM push_notification_deliveries/i.test(query.sql)));
});

test("cron rejects missing secrets and dispatches only with the configured bearer token", async () => {
  let dispatched = 0;
  const route = compile("../src/app/api/cron/push-notifications/route.ts", {
    "@/lib/env": { envValue: () => "cron-secret" },
    "@/lib/push-notification-dispatcher": { dispatchDuePushNotifications: async () => { dispatched += 1; return { sent: 2 }; } },
  });

  const denied = await route.GET(new Request("https://starlim.vercel.app/api/cron/push-notifications"));
  assert.equal(denied.status, 401);
  const allowed = await route.GET(new Request("https://starlim.vercel.app/api/cron/push-notifications", { headers: { authorization: "Bearer cron-secret" } }));
  assert.equal(allowed.status, 200);
  assert.equal(dispatched, 1);
});
