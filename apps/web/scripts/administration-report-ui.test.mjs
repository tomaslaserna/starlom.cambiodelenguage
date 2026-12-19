import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const panel = readFileSync(new URL("../src/app/administration/administration-report-panel.tsx", import.meta.url), "utf8");
const page = readFileSync(new URL("../src/app/administration/page.tsx", import.meta.url), "utf8");
const route = readFileSync(new URL("../src/app/api/pdfs/administration/report/route.ts", import.meta.url), "utf8");
const report = readFileSync(new URL("../src/lib/administration-report.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../../supabase/migrations/20261216170000_administration_monthly_reports.sql", import.meta.url), "utf8");

test("Administracion ofrece rango, descarga e historial mensual", () => {
  assert.match(panel, /Descargar reporte/);
  assert.match(panel, /name="from"/);
  assert.match(panel, /name="to"/);
  assert.match(panel, /max=\{today\}/);
  assert.match(panel, /Cierres mensuales guardados/);
  assert.match(page, /listMonthlyAdministrationReports/);
});

test("el endpoint exige todas las lecturas administrativas", () => {
  for (const permission of ["ADMIN_BALANCE_READ_PERMISSION", "ADMIN_METRICS_READ_PERMISSION", "ADMIN_TREASURY_READ_PERMISSION", "ADMIN_ACCOUNTS_PAYABLE_READ_PERMISSION", "ADMIN_SALARIES_READ_PERMISSION"]) assert.match(route, new RegExp(permission));
  assert.match(route, /pdfResponse\([^;]+,false\)/s);
});

test("el reporte toma el vendedor desde la columna vigente de ventas", () => {
  assert.match(report, /s\.seller_name/);
  assert.doesNotMatch(report, /s\.seller\b/);
});

test("el historial mensual es inmutable y aislado por empresa", () => {
  assert.match(migration, /UNIQUE \(empresa_id, period\)/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /GRANT SELECT, INSERT/);
  assert.doesNotMatch(migration, /GRANT[^;]*UPDATE/);
  assert.match(migration, /app\.current_empresa_id/);
});
