import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const { unstable_getResponseFromNextConfig } = require("next/experimental/testing/server");
const webRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWebModule(file, substitutes = new Map(), modules = new Map()) {
  const path = [file, `${file}.ts`, `${file}.tsx`].find(existsSync);
  assert.ok(path, `Expected source module ${file}`);
  if (modules.has(path)) return modules.get(path).exports;
  const loaded = { exports: {} };
  modules.set(path, loaded);
  const source = readFileSync(path, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const localRequire = (specifier) => {
    if (substitutes.has(specifier)) return substitutes.get(specifier);
    if (specifier.startsWith("@/")) {
      return loadWebModule(resolve(webRoot, "src", specifier.slice(2)), substitutes, modules);
    }
    if (specifier.startsWith(".")) {
      return loadWebModule(resolve(dirname(path), specifier), substitutes, modules);
    }
    return require(specifier);
  };
  Function("module", "exports", "require", compiled)(loaded, loaded.exports, localRequire);
  return loaded.exports;
}

const destinations = [
  { href: "/administration", label: "Administración", permission: "admin.balance.ver" },
  { href: "/administration/results", label: "Resultados", permission: "admin.metricas.ver" },
  { href: "/administration/treasury", label: "Tesorería", permission: "admin.tesoreria.ver" },
  { href: "/administration/obligations", label: "Obligaciones", permission: "admin.cuentas_por_pagar.ver" },
];
const allPermissions = destinations.map(({ permission }) => permission);

function renderSidebar(pathname, query, permissions = allPermissions) {
  const substitutes = new Map([
    ["next/navigation", { usePathname: () => pathname, useSearchParams: () => new URLSearchParams(query) }],
    ["@/components/ui", { AppIcon: () => null, cn: (...classes) => classes.join(" ") }],
    ["@/lib/auth", {}],
    ["@/lib/db", {}],
  ]);
  const { authorizedNavigationSections, emptyNavigationIndicators } = loadWebModule(resolve(webRoot, "src/lib/navigation.ts"), substitutes);
  const { ShellNavigation } = loadWebModule(resolve(webRoot, "src/components/shell-navigation.tsx"), substitutes);
  const sections = authorizedNavigationSections({ allowedPermissionKeys: new Set(permissions) })
    .filter(({ label }) => label === "Administración");
  return renderToStaticMarkup(createElement(ShellNavigation, {
    active: pathname.startsWith("/administration") ? "administration" : "home",
    sections,
    indicators: emptyNavigationIndicators(),
  }));
}

function anchors(markup) {
  return [...markup.matchAll(/<a\b([^>]*)>.*?<span[^>]*>([^<]*)<\/span>.*?<\/a>/g)]
    .map(([, attrs, label]) => ({ href: attrs.match(/\bhref="([^"]+)"/)?.[1], label }));
}

test("renders the four Administration destinations as actual anchors carrying the selected month", () => {
  const markup = renderSidebar("/administration/results", "month=2026-11&notice=guardado");
  assert.deepEqual(anchors(markup), destinations.map(({ href, label }) => ({ href: `${href}?month=2026-11`, label })));
  assert.match(markup, /<a aria-current="page"[^>]*href="\/administration\/results\?month=2026-11"/);
});

test("does not carry invalid or unrelated month selections into Administration links", () => {
  const expected = destinations.map(({ href, label }) => ({ href, label }));
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-13")), expected);
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-11&month=2026-12")), expected);
  assert.deepEqual(anchors(renderSidebar("/sales", "month=2026-11")), expected);
});

test("omits destinations without their read permission from the server-authorized sidebar", () => {
  assert.deepEqual(anchors(renderSidebar("/administration/treasury", "month=2026-11", ["admin.tesoreria.ver"])), [
    { href: "/administration/treasury?month=2026-11", label: "Tesorería" },
  ]);
  assert.deepEqual(anchors(renderSidebar("/sales", "", [])), []);
});

test("redirects old finance routes with a temporary status while preserving the month", async () => {
  const { default: nextConfig } = loadWebModule(resolve(webRoot, "next.config.ts"));
  for (const [source, destination] of [
    ["/balance", "/administration/results"],
    ["/cash", "/administration/treasury"],
    ["/rentabilidad", "/administration/results"],
    ["/treasury/cash-flow", "/administration/treasury"],
    ["/treasury/accounts-payable", "/administration/obligations"],
  ]) {
    const response = await unstable_getResponseFromNextConfig({
      url: `https://starlim.test${source}?month=2026-11`,
      nextConfig,
    });
    assert.equal(response.status, 307, source);
    assert.equal(response.headers.get("location"), `https://starlim.test${destination}?month=2026-11`, source);
  }
});

function loadPage(file, permissions) {
  const substitutes = new Map([
    ["@/lib/auth", { requireStaffSession: async () => ({ role: "administrative", companyId: "1" }) }],
    ["@/lib/db", { queryWithCompanyContext: async () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/route-auth", {
      ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION: { resource: "admin.cuentas_por_pagar", action: "ver" },
      ADMIN_BALANCE_READ_PERMISSION: { resource: "admin.balance", action: "ver" },
      ADMIN_METRICS_READ_PERMISSION: { resource: "admin.metricas", action: "ver" },
      ADMIN_SALARIES_READ_PERMISSION: { resource: "admin.sueldos", action: "ver" },
      ADMIN_TREASURY_READ_PERMISSION: { resource: "admin.tesoreria", action: "ver" },
      sessionAllows: async (_session, required) => required.some(({ resource, action }) => permissions.includes(`${resource}.${action}`)),
    }],
    ["@/components/module-page", {}],
    ["@/components/ui", { cn: (...classes) => classes.join(" ") }],
    ["@/lib/admin-metrics", { getAccountsPayable: () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/finance", { getBalanceDashboard: () => { throw new Error("Unexpected finance read"); } }],
    ["@/lib/administration-closure", {}],
    ["@/lib/monthly-cost-ledger", {}],
    ["@/lib/profitability", {}],
    ["@/lib/treasury-read", {}],
    ["./actions", {}],
    ["./workspace", { CostObligationsWorkspace: () => null }],
    ["./treasury-workspace", {}],
  ]);
  return loadWebModule(resolve(webRoot, "src/app/administration", file), substitutes).default;
}

test("redirects legacy views to canonical paths and preserves the selected month and action notice", async () => {
  const overview = loadPage("page.tsx", allPermissions);
  for (const [view, href] of [
    ["control", "/administration"],
    ["equity", "/administration"],
    ["results", "/administration/results"],
    ["treasury", "/administration/treasury"],
    ["obligations", "/administration/obligations"],
  ]) {
    await assert.rejects(overview({ searchParams: Promise.resolve({ view, month: "2026-11", notice: "Pago guardado" }) }), {
      digest: `NEXT_REDIRECT;replace;${href}?month=2026-11&notice=Pago+guardado;307;`,
    });
  }
  await assert.rejects(overview({ searchParams: Promise.resolve({ view: "treasury", month: "2026-13" }) }), {
    digest: "NEXT_REDIRECT;replace;/administration/treasury;307;",
  });
});

test("a direct request to any destination enforces its server read permission before financial reads", async () => {
  for (const [file, excluded] of [
    ["page.tsx", "admin.balance.ver"],
    ["results/page.tsx", "admin.metricas.ver"],
    ["treasury/page.tsx", "admin.tesoreria.ver"],
    ["obligations/page.tsx", "admin.cuentas_por_pagar.ver"],
  ]) {
    const page = loadPage(file, allPermissions.filter((permission) => permission !== excluded));
    await assert.rejects(page({ searchParams: Promise.resolve({}) }), {
      digest: "NEXT_REDIRECT;replace;/;307;",
    });
  }
});

test("the transitional payments section requires all of its original permissions", async (t) => {
  const previousFlag = process.env.COST_OBLIGATIONS_ENABLED;
  process.env.COST_OBLIGATIONS_ENABLED = "true";
  t.after(() => {
    if (previousFlag === undefined) delete process.env.COST_OBLIGATIONS_ENABLED;
    else process.env.COST_OBLIGATIONS_ENABLED = previousFlag;
  });
  const request = { searchParams: Promise.resolve({ section: "payments", month: "2026-11" }) };
  const withoutSalaryPermission = loadPage("obligations/page.tsx", allPermissions);
  await assert.rejects(withoutSalaryPermission(request), { digest: "NEXT_REDIRECT;replace;/;307;" });

  const withAllPermissions = loadPage("obligations/page.tsx", [...allPermissions, "admin.sueldos.ver"]);
  const page = await withAllPermissions(request);
  assert.equal(page.props.endpoint, "/api/administration/cost-obligations");
  assert.equal(page.props.initialMonth, "2026-11");
});
