import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const webRoot = join(import.meta.dirname, "..");

async function loadModule(relativePath) {
  const absolutePath = join(webRoot, relativePath);
  if (!existsSync(absolutePath)) return null;
  return import(pathToFileURL(absolutePath).href);
}

function pngDimensions(relativePath) {
  const absolutePath = join(webRoot, relativePath);
  assert.equal(existsSync(absolutePath), true, `${relativePath} must exist`);
  const bytes = readFileSync(absolutePath);
  assert.equal(bytes.subarray(1, 4).toString("ascii"), "PNG", `${relativePath} must be a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("manifest exposes standalone branded install metadata", async () => {
  const loaded = await loadModule("src/app/manifest.ts");
  assert.ok(loaded, "src/app/manifest.ts must exist");

  const manifest = loaded.default();
  assert.equal(manifest.name, "Starlim");
  assert.equal(manifest.short_name, "Starlim");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.background_color, "#f5f7fb");
  assert.equal(manifest.theme_color, "#075ac7");
  assert.equal(manifest.orientation, "portrait-primary");
  assert.deepEqual(manifest.categories, ["business", "productivity"]);
  assert.deepEqual(
    manifest.icons,
    [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  );
});

test("root metadata advertises the iOS installed experience", async () => {
  const loaded = await loadModule("src/lib/pwa-metadata.ts");
  assert.ok(loaded, "src/lib/pwa-metadata.ts must exist");
  assert.deepEqual(loaded.pwaMetadata.appleWebApp, {
    capable: true,
    statusBarStyle: "default",
    title: "Starlim",
  });
  assert.equal(loaded.pwaMetadata.manifest, "/manifest.webmanifest");
});

test("required install icons exist with their declared dimensions", () => {
  assert.deepEqual(pngDimensions("public/icons/icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngDimensions("public/icons/icon-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngDimensions("public/icons/icon-maskable-512.png"), { width: 512, height: 512 });
  assert.deepEqual(pngDimensions("src/app/apple-icon.png"), { width: 180, height: 180 });
});

test("the service worker is never served from a stale CDN cache", () => {
  const config = readFileSync(join(webRoot, "next.config.ts"), "utf8");
  assert.match(config, /source:\s*["']\/sw\.js["']/);
  assert.match(config, /Cache-Control["'],\s*value:\s*["']no-cache, no-store, must-revalidate["']/);
});

function loadServiceWorker({ fetchImpl = async () => ({ source: "network" }), cacheMatch = async () => ({ source: "offline" }), cacheKeys = [] } = {}) {
  const workerPath = join(webRoot, "public/sw.js");
  assert.equal(existsSync(workerPath), true, "public/sw.js must exist");
  const listeners = new Map();
  const cacheWrites = [];
  const cacheDeletes = [];
  const context = {
    URL,
    fetch: fetchImpl,
    caches: {
      open: async () => ({
        addAll: async (entries) => cacheWrites.push(...entries),
      }),
      keys: async () => cacheKeys,
      delete: async (key) => { cacheDeletes.push(key); return true; },
      match: cacheMatch,
    },
    self: {
      location: { origin: "https://starlim.vercel.app" },
      addEventListener: (name, listener) => listeners.set(name, listener),
      clients: { claim: async () => undefined },
      skipWaiting: async () => undefined,
    },
  };
  vm.runInNewContext(readFileSync(workerPath, "utf8"), context, { filename: workerPath });
  return { listeners, cacheWrites, cacheDeletes };
}

function fetchEvent(url, { method = "GET", mode = "cors", destination = "" } = {}) {
  let responsePromise = null;
  return {
    request: { url, method, mode, destination },
    respondWith: (promise) => { responsePromise = Promise.resolve(promise); },
    response: () => responsePromise,
  };
}

test("service worker bypasses private, authentication and non-GET requests", async () => {
  const { listeners } = loadServiceWorker();
  const handler = listeners.get("fetch");
  assert.equal(typeof handler, "function");

  for (const event of [
    fetchEvent("https://starlim.vercel.app/api/customers"),
    fetchEvent("https://starlim.vercel.app/login"),
    fetchEvent("https://starlim.vercel.app/api/payments", { method: "POST" }),
    fetchEvent("https://other.example/icon.png"),
  ]) {
    handler(event);
    assert.equal(event.response(), null, `${event.request.method} ${event.request.url} must stay on the network`);
  }
});

test("offline navigation returns only the static fallback without caching business pages", async () => {
  let networkCalls = 0;
  const offline = { source: "offline" };
  const { listeners } = loadServiceWorker({
    fetchImpl: async () => { networkCalls += 1; throw new Error("offline"); },
    cacheMatch: async (key) => key === "/offline.html" ? offline : null,
  });
  const event = fetchEvent("https://starlim.vercel.app/customers/123", { mode: "navigate" });
  listeners.get("fetch")(event);
  assert.equal(await event.response(), offline);
  assert.equal(networkCalls, 1);
});

test("install precache contains only the offline shell", async () => {
  const { listeners, cacheWrites } = loadServiceWorker();
  let installPromise;
  listeners.get("install")({ waitUntil: (promise) => { installPromise = promise; } });
  await installPromise;
  assert.deepEqual(cacheWrites, ["/offline.html"]);
});

test("activation removes only obsolete Starlim shell caches", async () => {
  const { listeners, cacheDeletes } = loadServiceWorker({ cacheKeys: ["starlim-shell-v0", "starlim-shell-v1", "another-app-v3"] });
  let activationPromise;
  listeners.get("activate")({ waitUntil: (promise) => { activationPromise = promise; } });
  await activationPromise;
  assert.deepEqual(cacheDeletes, ["starlim-shell-v0"]);
});

test("PWA platform detection supports installed and manual iPhone flows", async () => {
  const loaded = await loadModule("src/lib/pwa-platform.ts");
  assert.ok(loaded, "src/lib/pwa-platform.ts must exist");
  assert.equal(loaded.detectPwaPlatform({ userAgent: "Mozilla/5.0 (iPhone)", standalone: false, displayModeStandalone: false }), "ios-manual");
  assert.equal(loaded.detectPwaPlatform({ userAgent: "Mozilla/5.0 (Linux; Android 14)", standalone: false, displayModeStandalone: false }), "browser");
  assert.equal(loaded.detectPwaPlatform({ userAgent: "Mozilla/5.0 (iPhone)", standalone: true, displayModeStandalone: false }), "installed");
  assert.equal(loaded.shouldRegisterServiceWorker({ isProduction: true, serviceWorkerSupported: true }), true);
  assert.equal(loaded.shouldRegisterServiceWorker({ isProduction: false, serviceWorkerSupported: true }), false);
  assert.equal(loaded.serviceWorkerRegistrationTiming("complete"), "now");
  assert.equal(loaded.serviceWorkerRegistrationTiming("interactive"), "load");
});
