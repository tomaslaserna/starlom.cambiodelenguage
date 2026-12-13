import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const webRoot = fileURLToPath(new URL("../", import.meta.url));

function loadWebModule(file, substitutes = new Map(), modules = new Map()) {
  const path = [file, `${file}.ts`, `${file}.tsx`, resolve(file, "index.ts"), resolve(file, "index.tsx")]
    .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  assert.ok(path, `Expected source module ${file}`);
  if (modules.has(path)) return modules.get(path).exports;
  const loaded = { exports: {} };
  modules.set(path, loaded);
  const compiled = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const localRequire = (specifier) => {
    if (substitutes.has(specifier)) return substitutes.get(specifier);
    if (specifier.startsWith("@/")) return loadWebModule(resolve(webRoot, "src", specifier.slice(2)), substitutes, modules);
    if (specifier.startsWith(".")) return loadWebModule(resolve(dirname(path), specifier), substitutes, modules);
    return require(specifier);
  };
  Function("module", "exports", "require", compiled)(loaded, loaded.exports, localRequire);
  return loaded.exports;
}

const data = {
  month: "2026-11",
  asOf: "2026-11-24",
  available: 425000,
  receivables: 860000,
  stock: 1320000,
  obligations: 310000,
  estimatedObligations: 50000,
  patrimony: 2295000,
  result: 240000,
  salaryComplete: true,
  availability: { available: null, obligations: null, stock: null, patrimony: null },
  foreignBalances: [{ currency: "USD", balance: 1500 }],
  foreignPositions: [{ currency: "USD", assets: 1500, obligations: 400, net: 1100 }],
  priorities: [
    { kind: "salesCost", label: "2 ventas con costo incompleto", sourceLabel: "Resultado gerencial", href: "/administration/results?month=2026-11" },
    { kind: "reconciliation", label: "3 líneas de extracto por conciliar", sourceLabel: "Cuentas de tesorería", href: "/administration/treasury?month=2026-11" },
    { kind: "sevenDays", label: "Santander · E-cheq 42", sourceLabel: "E-cheq emitido", href: "/administration/obligations?month=2026-11&item=echeq%3A42" },
    { kind: "opening", label: "Falta el saldo inicial de Caja", sourceLabel: "Caja", href: "/administration/treasury?month=2026-11&account=2" },
    { kind: "sevenDays", label: "AFASON · Compra", sourceLabel: "Compra a proveedor", href: "/administration/obligations?month=2026-11&item=compra%3A4" },
    { kind: "overdue", label: "Municipalidad · Tasa vencida", sourceLabel: "Obligación fiscal", href: "/administration/obligations?month=2026-11&item=impuesto%3A9" },
  ],
  sources: {
    available: "/administration/treasury?month=2026-11",
    receivables: "/payments/accounts",
    stock: "/products",
    obligations: "/administration/obligations?month=2026-11",
    patrimony: "/administration?month=2026-11",
    result: "/administration/results?month=2026-11",
  },
};

const visibility = { results: true, treasury: true, obligations: true };

test("Overview renders the six approved linked values, current position and urgency-ordered priorities", () => {
  const { OverviewWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/overview-workspace"));
  const html = renderToStaticMarkup(createElement(OverviewWorkspace, { data, month: "2026-11", visibility }));

  for (const label of [
    "Disponible en cuentas",
    "Cuentas por cobrar",
    "Stock valorizado",
    "Obligaciones pendientes",
    "Patrimonio neto observable",
    "Resultado gerencial del mes",
  ]) assert.equal(html.match(new RegExp(label, "g"))?.length, 1, label);

  for (const href of Object.values(data.sources)) assert.match(html, new RegExp(`href="${href.replace(/[?]/g, "\\?").replace(/[&]/g, "&amp;")}"`));
  assert.match(html, /Posición observable al 24\/11\/2026/);
  assert.match(html, /USD[^]*1[\s.]?500/);
  assert.match(html, /No se convierte ni se suma al patrimonio principal en ARS/);

  let cursor = -1;
  for (const label of [
    "Municipalidad · Tasa vencida",
    "AFASON · Compra",
    "Santander · E-cheq 42",
    "Falta el saldo inicial de Caja",
    "3 líneas de extracto por conciliar",
    "2 ventas con costo incompleto",
  ]) {
    const next = html.indexOf(label);
    assert.ok(next > cursor, `${label} follows the urgency order`);
    cursor = next;
  }
  for (const priority of data.priorities) assert.match(html, new RegExp(`href="${priority.href.replace(/[?]/g, "\\?").replace(/[&]/g, "&amp;")}"`));
  assert.doesNotMatch(html, /Condiciones de cierre|Accesos rápidos|href="\/(?:cash|balance|rentabilidad)/);
});

test("Overview hides unauthorized sections and explains unavailable permitted values instead of inventing zero", () => {
  const { OverviewWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/overview-workspace"));
  const html = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data: {
      ...data,
      available: null,
      stock: null,
      obligations: null,
      patrimony: null,
      result: null,
      availability: {
        ...data.availability,
        available: "missing-opening-balance",
        stock: "missing-stock-cost",
        obligations: "missing-obligation-amount",
        patrimony: "missing-opening-balance",
      },
      priorities: [
        { kind: "opening", label: "Falta el saldo inicial de Caja", sourceLabel: "Caja", href: data.sources.available },
        { kind: "stockCost", label: "4 productos con stock sin costo", sourceLabel: "Stock valorizado", href: data.sources.stock },
      ],
    },
    month: "2026-11",
    visibility: { results: false, treasury: true, obligations: false },
  }));

  assert.match(html, /Disponible en cuentas[^]*No disponible[^]*Falta completar el saldo inicial/);
  assert.match(html, /Stock valorizado[^]*No disponible[^]*Hay productos con stock sin costo/);
  assert.doesNotMatch(html, /Obligaciones pendientes|Resultado gerencial del mes/);
  assert.doesNotMatch(html, /Tasa vencida|ventas con costo incompleto/);
  assert.match(html, /El patrimonio requiere completar Tesorería y Obligaciones/);

  const treasuryPrivate = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data,
    month: "2026-11",
    visibility: { results: true, treasury: false, obligations: true },
  }));
  assert.doesNotMatch(treasuryPrivate, /Disponible en cuentas/);
  assert.match(treasuryPrivate, /USD[^]*Obligaciones[^]*400/);
  assert.doesNotMatch(treasuryPrivate, /USD[^]*Disponible[^]*1[\s.]?500/);
});

test("Overview shows a useful clean state instead of an empty priorities card", () => {
  const { OverviewWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/overview-workspace"));
  const html = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data: { ...data, priorities: [] },
    month: "2026-11",
    visibility,
  }));
  assert.match(html, /No hay intervenciones pendientes con la información disponible/);
});

test("Overview makes hidden salaries and foreign liabilities explicit without inventing patrimony", () => {
  const { OverviewWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/overview-workspace"));
  const html = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data: {
      ...data,
      salaryComplete: false,
      patrimony: 999999999,
      availability: { ...data.availability, obligations: "salaries-hidden", patrimony: "salaries-hidden" },
      foreignPositions: data.foreignPositions.map((group) => ({ ...group, net: null })),
    },
    month: "2026-11",
    visibility,
  }));
  assert.match(html, /Obligaciones visibles, sin sueldos/);
  assert.match(html, /Patrimonio neto observable[^]*No disponible[^]*permiso para ver sueldos/);
  assert.doesNotMatch(html, /999\.999\.999/);
  assert.match(html, /USD[^]*Disponible[^]*1[\s.]?500[^]*Obligaciones visibles, sin sueldos[^]*400[^]*Posición neta[^]*No disponible/);
});

test("Overview explains the authoritative unavailable cause", () => {
  const { OverviewWorkspace } = loadWebModule(resolve(webRoot, "src/app/administration/overview-workspace"));
  const noAccount = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data: { ...data, available: null, availability: { ...data.availability, available: "no-ars-account" } },
    month: "2026-11",
    visibility,
  }));
  assert.match(noAccount, /No hay una cuenta activa en pesos/);
  assert.doesNotMatch(noAccount, /Falta completar saldos iniciales/);

  const missingStructure = renderToStaticMarkup(createElement(OverviewWorkspace, {
    data: { ...data, obligations: null, availability: { ...data.availability, obligations: "missing-obligation-register" } },
    month: "2026-11",
    visibility,
  }));
  assert.match(missingStructure, /registro estructural de obligaciones no está disponible/);
});

test("Overview page reads the unified model and applies section permissions before rendering", () => {
  const source = readFileSync(resolve(webRoot, "src/app/administration/page.tsx"), "utf8");
  assert.match(source, /readAdministrationOverview/);
  assert.match(source, /ADMIN_BALANCE_READ_PERMISSION/);
  assert.match(source, /ADMIN_METRICS_READ_PERMISSION/);
  assert.match(source, /ADMIN_TREASURY_READ_PERMISSION/);
  assert.match(source, /ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION/);
  assert.match(source, /ADMIN_SALARIES_READ_PERMISSION/);
  assert.match(source, /includeSalaries:\s*canReadSalaries/);
  assert.match(source, /<OverviewWorkspace/);
  assert.doesNotMatch(source, /LegacyAdministrationWorkspace/);
});
