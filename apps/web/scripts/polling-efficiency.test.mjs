import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("staff presence shares one request source across desktop and mobile views", () => {
  const modulePage = read("src/components/module-page.tsx");
  const presence = read("src/components/presence-indicator.tsx");

  assert.equal((modulePage.match(/<PresenceProvider>/g) ?? []).length, 1);
  assert.equal((modulePage.match(/<PresenceIndicator/g) ?? []).length, 2);
  assert.match(presence, /HEARTBEAT_MS = 60_000/);
  assert.match(presence, /useVisibilityAwarePolling/);
  assert.doesNotMatch(presence, /setInterval/);
});

test("shared polling pauses hidden tabs and refreshes immediately on return", () => {
  const polling = read("src/components/use-visibility-aware-polling.ts");

  assert.match(polling, /document\.visibilityState !== "visible"/);
  assert.match(polling, /document\.addEventListener\("visibilitychange"/);
  assert.match(polling, /void run\(\)/);
  assert.match(polling, /window\.setTimeout/);
  assert.doesNotMatch(polling, /setInterval/);
});

test("a notification poll waits for its interval, coalesces focus and visibility, and stops on unmount", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
  const cleanups = [];
  const hooks = {
    useRef: (current) => ({ current }),
    useEffect: (setup) => {
      const cleanup = setup();
      if (cleanup) cleanups.push(cleanup);
    },
  };
  const exports = {};
  const { outputText } = ts.transpileModule(read("src/components/use-visibility-aware-polling.ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(outputText, { exports, require: () => hooks, Date, document, window });

  let requests = 0;
  let finishRequest;
  exports.useVisibilityAwarePolling(() => {
    requests++;
    return new Promise(resolve => { finishRequest = resolve; });
  }, { intervalMs: 60_000, runImmediately: false, refreshOnFocus: true });
  const focus = () => window.dispatchEvent(new Event("focus"));
  const visibility = state => {
    document.visibilityState = state;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  focus();
  t.mock.timers.tick(59_999);
  assert.equal(requests, 0);
  t.mock.timers.tick(1);
  focus();
  visibility("hidden");
  visibility("visible");
  assert.equal(requests, 1);
  finishRequest();
  await new Promise(resolve => setImmediate(resolve));

  focus();
  visibility("hidden");
  t.mock.timers.tick(180_000);
  assert.equal(requests, 1);
  visibility("visible");
  focus();
  assert.equal(requests, 2);
  for (const cleanup of cleanups) cleanup();
  finishRequest();
  await new Promise(resolve => setImmediate(resolve));
  focus();
  t.mock.timers.tick(120_000);
  assert.equal(requests, 2);
});

test("session and portal payments use visibility-aware polling", () => {
  const session = read("src/components/session-keep-alive.tsx");
  const portal = read("src/app/portal/portal-app.tsx");
  const orderBuilder = read("src/app/portal/pedido/portal-order-builder.tsx");

  assert.match(session, /useVisibilityAwarePolling\(refresh/);
  for (const source of [portal, orderBuilder]) {
    assert.match(source, /PAYMENT_FAST_POLL_MS = 3_000/);
    assert.match(source, /PAYMENT_FAST_WINDOW_MS = 60_000/);
    assert.match(source, /PAYMENT_SLOW_POLL_MS = 10_000/);
    assert.match(source, /useVisibilityAwarePolling\(checkPayment/);
    assert.doesNotMatch(source, /setInterval/);
  }
});
