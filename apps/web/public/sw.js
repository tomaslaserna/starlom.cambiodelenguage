const SHELL_CACHE = "starlim-shell-v1";
const OFFLINE_URL = "/offline.html";
const PRIVATE_PATH_PREFIXES = ["/api/", "/login", "/logout"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll([OFFLINE_URL])));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("starlim-shell-") && key !== SHELL_CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (PRIVATE_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }

  const isImmutableAsset =
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/apple-icon.png";

  if (!isImmutableAsset) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (!response || !response.ok) return response;
        const copy = response.clone();
        void caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        return response;
      });
    }),
  );
});

const PUSH_DESTINATIONS = new Set(["/administration/treasury#echeqs", "/payments/accounts", "/calendar", "/sales-engine", "/crm/presupuestos"]);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safePushHref(rawHref) {
  if (typeof rawHref !== "string") return "/";
  if (PUSH_DESTINATIONS.has(rawHref)) return rawHref;
  try {
    const url = new URL(rawHref, self.location.origin);
    if (url.origin !== self.location.origin) return "/";
    const contract = url.searchParams.get("contract");
    if (UUID_PATTERN.test(contract) && rawHref === `/administration/contracts?contract=${contract}`) return rawHref;
    const obligation = url.hash.slice("#obligation-".length);
    if (UUID_PATTERN.test(obligation) && rawHref === `/administration/obligations#obligation-${obligation}`) return rawHref;
    const echeq = url.searchParams.get("echeq");
    if (/^[1-9]\d{0,18}$/.test(echeq) && rawHref === `/administration/treasury?echeq=${echeq}#echeq-${echeq}`) return rawHref;
    if (url.pathname !== "/calendar") return "/";
    const activity = url.searchParams.get("activity");
    if (!activity || !UUID_PATTERN.test(activity)) return "/calendar";
    return `/calendar?activity=${encodeURIComponent(activity)}`;
  } catch {
    return "/";
  }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch {
    payload = {};
  }
  const category = payload.category === "collections" || payload.category === "sales" ? payload.category : "calendar";
  const href = safePushHref(payload.href);
  const title = typeof payload.title === "string" && payload.title ? payload.title : "Starlim";
  const body = typeof payload.body === "string" && payload.body
    ? payload.body
    : "Abrí Starlim para revisar tus tareas.";
  const eventTag = typeof payload.eventKey === "string" && payload.eventKey
    ? payload.eventKey.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 120)
    : category;
  const shown = self.registration.showNotification(title, {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: `starlim-${eventTag}`,
    renotify: false,
    data: { href },
  });
  const deliveryId = typeof payload.deliveryId === "string" && UUID_PATTERN.test(payload.deliveryId) ? payload.deliveryId : "";
  const receiptToken = typeof payload.receiptToken === "string" ? payload.receiptToken : "";
  event.waitUntil(shown.then(async () => {
    if (!deliveryId || !receiptToken) return;
    try {
      await fetch("/api/push/receipts", {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deliveryId, receiptToken }),
      });
    } catch {
      // The server will perform one controlled retry when no receipt arrives.
    }
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawHref = event.notification.data?.href;
  const href = safePushHref(rawHref);
  const destination = new URL(href, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (windows) => {
    const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (existing) {
      if ("navigate" in existing) await existing.navigate(destination);
      return existing.focus();
    }
    return self.clients.openWindow(destination);
  }));
});
