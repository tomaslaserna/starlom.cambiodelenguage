import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const [shell, bell, source, route] = await Promise.all([
  readFile(new URL("../src/components/module-page.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/notification-bell.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/lib/operational-notifications.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/app/api/notifications/route.ts", import.meta.url), "utf8"),
]);

test("the notification center is mounted beside presence on desktop and mobile", () => {
  assert.equal((shell.match(/<NotificationBellProvider\s/g) ?? []).length, 1);
  assert.match(shell, /<NotificationBellProvider key=\{employeeKey\} employeeKey=\{employeeKey\} initialSnapshot=\{notifications\}/);
  assert.match(shell, /const employeeKey = `\$\{session.companyId\}:\$\{session.userId\}`/);
  assert.match(shell, /<PresenceIndicator\s*\/>\s*<NotificationBell/);
  assert.match(shell, /<NotificationBell compact\s*\/>/);
  assert.match(bell, /useContext\(NotificationBellContext\)/);
});

test("notifications refresh without reloading the ERP", () => {
  assert.match(bell, /fetch\("\/api\/notifications"/);
  assert.match(bell, /POLL_INTERVAL_MS = 60_000/);
  assert.match(bell, /runImmediately: false, refreshOnFocus: true/);
  assert.doesNotMatch(bell.slice(bell.indexOf("export function NotificationBell(")), /fetch\(/);
  assert.match(route, /Cache-Control", "private, no-store/);
});

test("both bell views receive only their employee's snapshot from one polling provider", () => {
  const require = createRequire(import.meta.url);
  const pollingOptions = [];
  const imports = {
    "@/components/notification-scroll-lock": { lockNotificationBackgroundScroll: () => () => undefined },
    "@/components/push-notification-settings": { usePushNotificationSettings: () => {
      pushInitializations++;
      return "Preferencias del dispositivo";
    } },
    "@/components/use-visibility-aware-polling": {
      useVisibilityAwarePolling: (_refresh, options) => pollingOptions.push(options),
    },
    "@/components/ui": { AppIcon: () => null, cn: () => "" },
    "next/link": ({ href, children }) => createElement("a", { href }, children),
  };
  const exports = {};
  const { outputText } = ts.transpileModule(bell, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  runInNewContext(outputText, { exports, require: name => imports[name] ?? require(name) });
  function renderHeader(employeeKey, title) {
    const initialSnapshot = {
      items: [{ id: "task", title, detail: "", href: "/calendar", category: "tasks", priority: "normal", count: 1 }],
      pendingCount: 1, urgentCount: 0, generatedAt: "2026-11-30T10:00:00Z",
    };
    return renderToStaticMarkup(createElement(exports.NotificationBellProvider, { employeeKey, initialSnapshot },
      createElement(exports.NotificationBell), createElement(exports.NotificationBell, { compact: true })));
  }
  let pushInitializations = 0;
  const first = renderHeader("1:a", "Recordatorio de A");
  assert.equal(pushInitializations, 1);
  assert.equal((first.match(/Preferencias del dispositivo/g) ?? []).length, 2);
  const second = renderHeader("2:b", "Recordatorio de B");
  assert.equal(pushInitializations, 2);
  assert.equal((first.match(/Recordatorio de A/g) ?? []).length, 2);
  assert.equal((second.match(/Recordatorio de B/g) ?? []).length, 2);
  assert.doesNotMatch(first, /Recordatorio de B/);
  assert.doesNotMatch(second, /Recordatorio de A/);
  assert.equal(pollingOptions.length, 2);
});

test("all requested operational sources have a destination", () => {
  for (const category of ["missions", "collections", "deliveries", "fiscal", "purchases", "tasks"]) {
    assert.match(source, new RegExp(`category: \\"${category}\\"`));
  }
  for (const href of ["/sales-engine", "/payments/accounts", "/orders", "/billing", "/purchases/replenishment", "/calendar"]) {
    assert.match(source, new RegExp(href.replaceAll("/", "\\/")));
  }
});

test("permission checks prevent irrelevant operational alerts", () => {
  for (const permission of ["crm.ver", "cobranzas.ver", "pedidos.ver", "ventas.ver", "compras.ver"]) {
    assert.match(source, new RegExp(permission.replace(".", "\\.")));
  }
});

test("the bell only surfaces current work instead of historical backlogs", () => {
  assert.match(source, /lead\.nextFollowup === today/);
  assert.match(source, /signal\.followUpOn === today/);
  assert.match(source, /sale\.dueDate === today/);
  assert.match(source, /sale\.overdueDays === 1/);
  assert.match(source, /= CURRENT_DATE - 3/);
  assert.match(source, /today_delivery\.created_at::date = CURRENT_DATE/);
  assert.match(source, /pendingCount: actionable\.length/);
});
