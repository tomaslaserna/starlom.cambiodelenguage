import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";

const webRoot = join(import.meta.dirname, "..");

test("push availability explains iPhone installation and unsupported browsers", async () => {
  const helperPath = join(webRoot, "src/lib/push-browser.ts");
  assert.equal(existsSync(helperPath), true, "push browser helper must exist");
  const helper = await import(new URL(`../src/lib/push-browser.ts?${Date.now()}`, import.meta.url));

  assert.equal(helper.pushAvailability({ platform: "ios-manual", serviceWorker: true, pushManager: true, notifications: true }), "install-required");
  assert.equal(helper.pushAvailability({ platform: "installed", serviceWorker: true, pushManager: true, notifications: true }), "available");
  assert.equal(helper.pushAvailability({ platform: "browser", serviceWorker: false, pushManager: false, notifications: false }), "unsupported");
  assert.deepEqual(Array.from(helper.urlBase64ToUint8Array("AQIDBA")), [1, 2, 3, 4]);
});

test("notification settings make this device's activation status explicit", () => {
  const source = readFileSync(join(webRoot, "src/components/push-notification-settings.tsx"), "utf8");
  assert.match(source, /Notificaciones activas en este dispositivo/);
  assert.match(source, /Este dispositivo no recibe notificaciones/);
  assert.match(source, /Notification\.permission === "denied"/);
  assert.match(source, /Seguimientos/);
  assert.match(source, />Probar notificación</);
  assert.match(source, /api\("POST", \{ endpoint: subscription\.endpoint \}, "\/api\/push\/test"\)/);
});

test("opening mobile notifications locks the page behind the panel and restores it on close", async () => {
  const { lockNotificationBackgroundScroll } = await import(
    "../src/components/notification-scroll-lock.ts"
  );
  const classes = new Set(["existing"]);
  const documentLike = {
    documentElement: {
      classList: {
        add: (name) => classes.add(name),
        contains: (name) => classes.has(name),
        remove: (name) => classes.delete(name),
      },
      style: { overflow: "auto", overscrollBehavior: "contain" },
    },
    body: { style: { overflow: "scroll", overscrollBehavior: "auto" } },
  };

  const unlock = lockNotificationBackgroundScroll(documentLike);

  assert.equal(documentLike.documentElement.style.overflow, "hidden");
  assert.equal(documentLike.documentElement.style.overscrollBehavior, "none");
  assert.equal(documentLike.body.style.overflow, "hidden");
  assert.equal(documentLike.body.style.overscrollBehavior, "none");
  assert.equal(classes.has("notification-panel-open"), true);

  unlock();

  assert.deepEqual(documentLike.documentElement.style, { overflow: "auto", overscrollBehavior: "contain" });
  assert.deepEqual(documentLike.body.style, { overflow: "scroll", overscrollBehavior: "auto" });
  assert.equal(classes.has("notification-panel-open"), false);
  assert.equal(classes.has("existing"), true);
});

function loadWorker() {
  const listeners = new Map();
  const shown = [];
  const opened = [];
  const focused = [];
  const context = {
    URL,
    fetch: async () => ({ ok: true, clone: () => ({}) }),
    caches: {
      open: async () => ({ addAll: async () => undefined, put: async () => undefined }),
      keys: async () => [],
      delete: async () => true,
      match: async () => null,
    },
    self: {
      location: { origin: "https://starlim.vercel.app" },
      addEventListener: (name, listener) => listeners.set(name, listener),
      clients: {
        claim: async () => undefined,
        matchAll: async () => [{ url: "https://starlim.vercel.app/", focus: async () => focused.push(true), navigate: async (url) => opened.push(url) }],
        openWindow: async (url) => opened.push(url),
      },
      registration: { showNotification: async (title, options) => shown.push({ title, options }) },
    },
  };
  vm.runInNewContext(readFileSync(join(webRoot, "public/sw.js"), "utf8"), context);
  return { listeners, shown, opened, focused };
}

test("service worker shows private generic pushes and opens only internal destinations", async () => {
  const worker = loadWorker();
  let pushPromise;
  worker.listeners.get("push")({
    data: { json: () => ({ eventKey: "collections:sale-346:overdue:0", title: "Cobro vencido · Café Rauss", body: "Venció hoy el remito #0346.", href: "/payments/accounts", category: "collections" }) },
    waitUntil: (promise) => { pushPromise = promise; },
  });
  await pushPromise;
  assert.equal(worker.shown.length, 1);
  assert.deepEqual(
    JSON.parse(JSON.stringify(worker.shown[0])),
    {
      title: "Cobro vencido · Café Rauss",
      options: {
        body: "Venció hoy el remito #0346.",
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        tag: "starlim-collections-sale-346-overdue-0",
        renotify: false,
        data: { href: "/payments/accounts" },
      },
    },
  );

  let clickPromise;
  let closed = false;
  worker.listeners.get("notificationclick")({
    notification: { data: { href: "https://evil.example/steal" }, close: () => { closed = true; } },
    waitUntil: (promise) => { clickPromise = promise; },
  });
  await clickPromise;
  assert.equal(closed, true);
  assert.deepEqual(worker.opened, ["https://starlim.vercel.app/"]);
  assert.deepEqual(worker.focused, [true]);
});

test("service worker opens a validated calendar activity and rejects malformed deep-links", async () => {
  const activityId = "11111111-1111-4111-8111-111111111111";
  const worker = loadWorker();
  let pushPromise;
  worker.listeners.get("push")({
    data: { json: () => ({ href: `/calendar?activity=${activityId}`, category: "calendar" }) },
    waitUntil: (promise) => { pushPromise = promise; },
  });
  await pushPromise;
  assert.equal(worker.shown[0].options.data.href, `/calendar?activity=${activityId}`);

  let clickPromise;
  worker.listeners.get("notificationclick")({
    notification: { data: { href: "/calendar?activity=not-a-uuid" }, close: () => undefined },
    waitUntil: (promise) => { clickPromise = promise; },
  });
  await clickPromise;
  assert.deepEqual(worker.opened, ["https://starlim.vercel.app/calendar"]);
});

test("service worker preserves internal sales destinations", async () => {
  const worker = loadWorker();
  let pushPromise;
  worker.listeners.get("push")({
    data: { json: () => ({ eventKey: "sales:lead:1:2026-12-09", title: "Recontactar", body: "Hoy", href: "/sales-engine", category: "sales" }) },
    waitUntil: (promise) => { pushPromise = promise; },
  });
  await pushPromise;
  assert.equal(worker.shown[0].options.data.href, "/sales-engine");
});
