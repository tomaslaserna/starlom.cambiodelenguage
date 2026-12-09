import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function loadTypeScript(path, aliases) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", compiled)(
    (specifier) => aliases[specifier] ?? require(specifier),
    compiledModule,
    compiledModule.exports,
  );
  return compiledModule.exports;
}

function subscription(endpoint = "https://push.example/device-1") {
  return {
    endpoint,
    keys: { p256dh: "p".repeat(65), auth: "a".repeat(16) },
    preferences: { collections: true, sales: true, calendar: true },
  };
}

test("saving subscriptions scopes every device to the current user and company", async () => {
  const calls = [];
  const domain = loadTypeScript("../src/lib/push-notifications.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/db": {
      withCompanyContext: async (companyId, callback) => callback({
        query: async (sql, params) => {
          calls.push({ companyId, sql, params });
          return { rows: [{ id: `sub-${calls.length}` }] };
        },
      }),
    },
    "@/lib/env": { envValue: (key) => key === "NEXT_PUBLIC_VAPID_PUBLIC_KEY" ? "public-vapid" : undefined },
  });
  const session = { companyId: 7, userId: "00000000-0000-4000-8000-000000000007" };

  await domain.savePushSubscription(session, subscription(), "Mobile Safari");
  await domain.savePushSubscription(session, subscription("https://push.example/device-2"), "Chrome Mobile");

  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.companyId), [7, 7]);
  assert.equal(calls[0].params[0], 7);
  assert.equal(calls[0].params[1], session.userId);
  assert.equal(calls[1].params[2], "https://push.example/device-2");
  assert.match(calls[0].sql, /ON CONFLICT \(endpoint\)/i);
});

test("subscription validation rejects insecure endpoints, malformed keys and empty preferences", async () => {
  const domain = loadTypeScript("../src/lib/push-notifications.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/db": { withCompanyContext: async () => assert.fail("database must not be called") },
    "@/lib/env": { envValue: () => "public-vapid" },
  });
  const session = { companyId: 1, userId: "00000000-0000-4000-8000-000000000001" };

  await assert.rejects(domain.savePushSubscription(session, { ...subscription(), endpoint: "http://push.example" }, ""), /seguro/i);
  await assert.rejects(domain.savePushSubscription(session, { ...subscription(), keys: { p256dh: "x", auth: "y" } }, ""), /claves/i);
  await assert.rejects(domain.savePushSubscription(session, { ...subscription(), preferences: { collections: false, sales: false, calendar: false } }, ""), /preferencia/i);
});

test("preference updates and deletion can only target the signed-in user's endpoint", async () => {
  const calls = [];
  const domain = loadTypeScript("../src/lib/push-notifications.ts", {
    "@/lib/api-response": { ApiError },
    "@/lib/db": {
      withCompanyContext: async (companyId, callback) => callback({
        query: async (sql, params) => {
          calls.push({ companyId, sql, params });
          return { rows: [{ id: "subscription-id" }] };
        },
      }),
    },
    "@/lib/env": { envValue: () => "public-vapid" },
  });
  const session = { companyId: 4, userId: "00000000-0000-4000-8000-000000000004" };
  const endpoint = "https://push.example/device";

  await domain.updatePushPreferences(session, { endpoint, collections: false, sales: true, calendar: true });
  await domain.deletePushSubscription(session, endpoint);

  for (const call of calls) {
    assert.match(call.sql, /empresa_id = \$1/i);
    assert.match(call.sql, /user_id = \$2/i);
    assert.deepEqual(call.params.slice(0, 3), [4, session.userId, endpoint]);
  }
  assert.match(calls[0].sql, /sales_enabled/i);
});

test("the subscription route authenticates writes and never returns the private VAPID key", async () => {
  let authenticated = 0;
  let saved = 0;
  const route = loadTypeScript("../src/app/api/push/subscriptions/route.ts", {
    "next/server": { NextResponse: { json: (body, init = {}) => ({ body, status: init.status ?? 200 }) } },
    "@/lib/api-response": { handleApiError: (error) => ({ body: { ok: false, error: error.message }, status: error.status ?? 500 }) },
    "@/lib/request-body": { readRequestBody: async (request) => request.body },
    "@/lib/route-auth": { requireApiSession: async () => { authenticated += 1; return { companyId: 3, userId: "user-3" }; } },
    "@/lib/push-notifications": {
      getPublicVapidKey: () => "public-vapid-key",
      listPushSubscriptions: async () => [],
      savePushSubscription: async () => { saved += 1; },
      updatePushPreferences: async () => undefined,
      deletePushSubscription: async () => undefined,
    },
  });

  const response = await route.POST({ body: subscription(), headers: new Headers({ "user-agent": "test" }) });
  const status = await route.GET();

  assert.equal(authenticated, 2);
  assert.equal(saved, 1);
  assert.deepEqual(response.body, { ok: true });
  assert.deepEqual(status.body, { ok: true, publicKey: "public-vapid-key", subscriptions: [] });
  assert.equal(JSON.stringify(status.body).includes("private"), false);
});
