import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
const helperUrl = new URL("../src/lib/push-subscription-repair.ts", import.meta.url);

function loadRepairHelper() {
  const source = existsSync(helperUrl) ? readFileSync(helperUrl, "utf8") : "";
  const output = ts.transpileModule(source, {
    compilerOptions: { esModuleInterop: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const compiledModule = { exports: {} };
  Function("require", "module", "exports", output)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

function subscription(endpoint) {
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: "p".repeat(65), auth: "a".repeat(16) } }),
  };
}

test("a granted device silently repairs a missing local push subscription", async () => {
  const helper = loadRepairHelper();
  assert.equal(typeof helper.repairPushSubscription, "function", "push repair helper must exist");
  const created = subscription("https://push.example/new-phone");
  const saved = [];
  let subscriptions = 0;

  const result = await helper.repairPushSubscription({
    permission: "granted",
    publicKey: "public-key",
    registeredEndpoints: ["https://push.example/old-phone"],
    current: null,
    subscribe: async () => { subscriptions += 1; return created; },
    save: async (value) => { saved.push(value.endpoint); },
  });

  assert.equal(subscriptions, 1);
  assert.deepEqual(saved, [created.endpoint]);
  assert.deepEqual(result, { subscription: created, repaired: true });
});

test("a local endpoint missing from Starlim is registered again without creating another subscription", async () => {
  const helper = loadRepairHelper();
  const current = subscription("https://push.example/current-phone");
  const saved = [];

  const result = await helper.repairPushSubscription({
    permission: "granted",
    publicKey: "public-key",
    registeredEndpoints: ["https://push.example/old-phone"],
    current,
    subscribe: async () => assert.fail("must reuse the browser subscription"),
    save: async (value) => { saved.push(value.endpoint); },
  });

  assert.deepEqual(saved, [current.endpoint]);
  assert.deepEqual(result, { subscription: current, repaired: true });
});

test("automatic repair never asks for permission or subscribes without a prior grant", async () => {
  const helper = loadRepairHelper();
  const result = await helper.repairPushSubscription({
    permission: "default",
    publicKey: "public-key",
    registeredEndpoints: [],
    current: null,
    subscribe: async () => assert.fail("must wait for an explicit user gesture"),
    save: async () => assert.fail("must not save without a subscription"),
  });

  assert.deepEqual(result, { subscription: null, repaired: false });
});

test("automatic repair respects an intentional device opt-out", async () => {
  const helper = loadRepairHelper();
  const result = await helper.repairPushSubscription({
    permission: "granted",
    autoRepairAllowed: false,
    publicKey: "public-key",
    registeredEndpoints: [],
    current: null,
    subscribe: async () => assert.fail("must respect the device opt-out"),
    save: async () => assert.fail("must not restore an intentionally disabled device"),
  });

  assert.deepEqual(result, { subscription: null, repaired: false });
});

test("a granted device with no local or server history stays disabled until the user opts in", async () => {
  const helper = loadRepairHelper();
  const result = await helper.repairPushSubscription({
    permission: "granted",
    publicKey: "public-key",
    registeredEndpoints: [],
    current: null,
    subscribe: async () => assert.fail("must not infer consent from the browser permission alone"),
    save: async () => assert.fail("must not create a new opt-in automatically"),
  });

  assert.deepEqual(result, { subscription: null, repaired: false });
});

test("notification settings invoke automatic repair while refreshing device state", () => {
  const source = readFileSync(new URL("../src/components/push-notification-settings.tsx", import.meta.url), "utf8");
  assert.match(source, /repairPushSubscription/);
  assert.match(source, /Notification\.permission/);
  assert.match(source, /localStorage/);
  assert.match(source, /Suscripci[oó]n reparada|reparad[ao]/i);
});
