import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import ts from "typescript";

const require = createRequire(import.meta.url);
function load(path, aliases = {}) {
  const js = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  Function("require", "module", "exports", js)((name) => aliases[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}

const format = load("../src/lib/format.ts");
const renderer = load("../src/lib/pdf/renderer.ts", { "../format": format });
const builder = load("../src/lib/pdf/administration-report.ts", { "@/lib/pdf/renderer": renderer });

function fixture() {
  return {
    reportVersion: 1, generatedAt: "2026-12-16T18:00:00.000Z", generatedBy: "Augusto Finocchietti",
    period: { from: "2026-11-01", to: "2026-11-30", endExclusive: "2026-12-01", monthlyKey: "2026-11", partialFuture: false, asOf: "2026-11-30", months: ["2026-11"], provisional: false },
    executive: { grossSales: 30124567.89, netSales: 24896337.1, tickets: 118, averageTicket: 255292.95, uniqueCustomers: 44, newCustomers: 7, lostCustomers: 3, collections: 27300400 },
    sales: {
      progression: [
        { from: "2026-11-01", to: "2026-11-07", total: 6200000 }, { from: "2026-11-08", to: "2026-11-14", total: 7115000 },
        { from: "2026-11-15", to: "2026-11-21", total: 8534567.89 }, { from: "2026-11-22", to: "2026-11-28", total: 6900000 }, { from: "2026-11-29", to: "2026-11-30", total: 1375000 },
      ],
      bySeller: [{ name: "Lucas La Serna", tickets: 42, total: 11200000 }, { name: "Augusto Finocchietti", tickets: 31, total: 8700000 }, { name: "Francisco Valdes", tickets: 25, total: 6100000 }, { name: "Matias Ferrer", tickets: 20, total: 4124567.89 }],
      topCustomers: [{ name: "Fabrica El Hornito Santiagueño", tickets: 9, total: 5728653 }, { name: "La Minuteria", tickets: 7, total: 2060774 }, { name: "La Cascada", tickets: 5, total: 1854638 }, { name: "Pinar Eventos", tickets: 4, total: 1647482 }], missingCostTickets: 1,
    },
    customers: { lostDefinition: "Cliente cuya ultima compra entregada supero 90 dias sin una nueva compra dentro del periodo.", new: [{ name: "Hotel Saint George", date: "2026-11-05" }, { name: "Salon Fratelli", date: "2026-11-18" }], lost: [{ name: "Cliente de muestra", date: "2026-11-22" }] },
    results: { netSales: 24896337.1, grossCost: 16700000, grossProfit: 8196337.1, operatingCosts: 5428228.07, operatingResult: 2768109.03, basis: "Cierre del mes calendario." },
    treasury: {
      accounts: [{ name: "Santander", currency: "ARS", statementDate: "2026-11-30", balance: 925151.66 }, { name: "Galicia", currency: "ARS", statementDate: "2026-11-30", balance: 91788.31 }, { name: "Mercado Pago", currency: "ARS", statementDate: "2026-11-30", balance: 30000 }],
      inflowsArs: 27300400, outflowsArs: 21954000,
      taxPosition: { vat: { accrued: 315788.8 }, sircreb: { estimated: 152249.09, actual: 125400 }, bankTax: { estimated: 86932.1, actual: 71200 }, totalPendingReserve: 358369.99 },
      movements: Array.from({ length: 24 }, (_, index) => ({ date: `2026-11-${String(index + 1).padStart(2, "0")}`, account: index % 2 ? "Santander" : "Galicia", concept: index % 3 ? `Cobro cliente ${index + 1}` : `Pago proveedor ${index + 1}`, direction: index % 3 ? "inflow" : "outflow", amount: 80000 + index * 12500 })),
    },
    obligations: { asOf: "2026-11-30", totalArs: 2215821.83, rows: [{ dueDate: "2026-12-05", kind: "Sueldo", beneficiary: "Francisco Valdes", concept: "Sueldo noviembre", currency: "ARS", balance: 800000 }, { dueDate: "2026-12-16", kind: "Contrato", beneficiary: "Banco Santander", concept: "Prestamo comercial - cuota 3", currency: "ARS", balance: 652841.83 }, { dueDate: "2026-12-20", kind: "Proveedor", beneficiary: "AFASON", concept: "Cuenta corriente", currency: "ARS", balance: 762980 }], qualityIssues: [] },
    contracts: [{ name: "Prestamo comercial Santander", counterparty: "Banco Santander", status: "Activo", installments: 6, paidInstallments: 2, nextDue: "2026-12-16" }, { name: "Prestamo Diego La Serna", counterparty: "Diego La Serna", status: "Activo", installments: 12, paidInstallments: 0, nextDue: "2027-01-15" }, { name: "Alquiler deposito", counterparty: "Llugdar", status: "Activo", installments: 36, paidInstallments: 4, nextDue: "2026-12-10" }],
  };
}

test("reporte administrativo genera un PDF profesional completo", async () => {
  const file = await builder.buildAdministrationReportPdf(fixture());
  assert.match(file.filename, /reporte_administrativo_contable_2026-11\.pdf/);
  assert.equal(file.buffer.subarray(0, 5).toString(), "%PDF-");
  assert.ok(file.buffer.length > 12000);
  if (process.env.WRITE_PDF_FIXTURES === "1") {
    const dir = new URL("../.next/administration-report-fixtures/", import.meta.url);
    mkdirSync(dir, { recursive: true });
    writeFileSync(new URL("reporte-administrativo-noviembre.pdf", dir), file.buffer);
  }
});
