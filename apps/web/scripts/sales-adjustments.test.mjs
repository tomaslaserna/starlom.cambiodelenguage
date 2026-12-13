import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Cargar Pedido ofrece venta, devolucion y agregado", () => {
  const page = read("src/app/orders/new/page.tsx");
  assert.match(page, /Pedido \/ venta/);
  assert.match(page, /Nota de credito \/ devolucion/);
  assert.match(page, /Nota de debito \/ agregado/);
  assert.match(page, /listSalesAdjustmentReferences/);
});

test("las notas exigen una venta entregada y ajustan stock y cuenta corriente", () => {
  const source = read("src/lib/sales-documents.ts");
  assert.match(source, /estado_pedido !== "entregado"/);
  assert.match(source, /La devolucion solo puede incluir productos de la venta vinculada/);
  assert.match(source, /supera las \$\{available\} unidades pendientes/);
  assert.match(source, /"ajuste_positivo" : "ajuste_negativo"/);
  assert.match(source, /INSERT INTO current_account_movements/);
  assert.match(source, /vatAmountsFromNet/);
  assert.match(source, /Stock insuficiente para/);
  assert.match(source, /input\.issueDate/);
  assert.match(source, /account_adjusted = true/);
  assert.match(source, /sales_internal_document_id/);
  assert.match(source, /invalidateAdminMetricsCache/);
  assert.match(source, /COALESCE\(MAX\(si\.description\), p\.name, '\(producto\)'\) AS name/);
});

test("cuenta corriente vincula la nota interna y su nota fiscal aprobada", () => {
  const accounts = read("src/lib/customer-accounts.ts");
  const movements = read("src/app/payments/accounts/[id]/statement-movements.tsx");
  const migration = read("../../supabase/migrations/20260826173928_link_account_movements_to_sales_documents.sql");
  assert.match(accounts, /m\.sales_internal_document_id/);
  assert.match(accounts, /fiscal\.operational_document_id = internal_note\.id/);
  assert.match(accounts, /fiscal\.fiscal_status = 'aprobado'/);
  assert.match(movements, /Ver nota interna/);
  assert.match(movements, /Ver nota de crédito fiscal/);
  assert.match(migration, /FOREIGN KEY \(sales_internal_document_id\)/);
  assert.match(migration, /UPDATE public\.current_account_movements/);
});

test("totales comerciales descuentan devoluciones y refrescan metricas", () => {
  const metrics = read("src/lib/admin-metrics.ts");
  const vendors = read("src/lib/vendors-management.ts");
  const customer = read("src/lib/customer-detail.ts");
  assert.match(metrics, /invalidateAdminMetricsCache/);
  assert.match(vendors, /adjustedSalesAmountSql/);
  assert.match(customer, /adjustedSalesAmountSql/);
});

test("ventas y metricas asignan ajustes a la fecha de la nota y muestran sus PDF", () => {
  const salesPage = read("src/app/sales/page.tsx");
  const salesVat = read("src/lib/sales-vat.ts");
  const metrics = read("src/lib/admin-metrics.ts");
  assert.match(salesPage, /sale\.adjustedAmount/);
  assert.match(salesPage, /Comprobantes asociados/);
  assert.match(salesPage, /sale\.associatedDocuments/);
  assert.match(salesPage, /\/api\/pdfs\/sales\/notes\/\$\{document\.id\}/);
  assert.match(salesVat, /adjustedSalesAmountSql/);
  assert.match(metrics, /COALESCE\(SUM\(cam\.debit\),0\) - COALESCE\(SUM\(cam\.credit\),0\)/);
  assert.match(metrics, /GROUP BY cam\.client_id/);
  assert.match(metrics, /activeAccountMovementWhereSql/);
  assert.match(metrics, /sid\.issue_date AS event_date/);
  assert.match(metrics, /to_char\(sid\.issue_date, 'YYYY-MM'\)/);
});

test("la fiscalizacion vinculada no duplica el impacto financiero", () => {
  const fiscal = read("src/lib/fiscal.ts");
  const approvals = read("src/lib/approvals.ts");
  const migration = read("../../supabase/migrations/20260824132533_sales_adjustment_accounting_integrity.sql");
  assert.match(fiscal, /operational_document_id/);
  assert.match(fiscal, /financialAlreadyAdjusted/);
  assert.match(fiscal, /operational_account_adjusted/);
  assert.match(fiscal, /requestedOperationalDocumentId/);
  assert.match(fiscal, /requestSaleFiscalNote/);
  assert.match(fiscal, /metadata->>'operationalDocumentId'/);
  assert.match(approvals, /metadata\.action === "fiscal_note"/);
  assert.match(approvals, /operationalDocumentId/);
  assert.doesNotMatch(fiscal, /UPDATE sales[\s\S]{0,1000}\n\s*issue_date\s*=/);
  assert.match(fiscal, /authorizeReservedInvoice/);
  assert.match(fiscal, /withInvoiceLock/);
  assert.match(migration, /sales_internal_documents_operational_fiscal_uidx/);
  assert.match(fiscal, /SELECT 'factura', \$3, \$4, \$5::numeric, \$6, 'pendiente', \$7::jsonb, \$2/);
  assert.doesNotMatch(fiscal, /SELECT 'factura', \$4, \$5, \$6::numeric, \$7, 'pendiente', \$8::jsonb, \$2/);
});

test("el ajuste hereda el comprobante original y fiscaliza automaticamente las facturas", () => {
  const documents = read("src/lib/sales-documents.ts");
  const action = read("src/app/orders/new/adjustment-actions.ts");
  const fields = read("src/app/orders/new/sales-adjustment-fields.tsx");
  const orders = read("src/lib/orders.ts");
  const accounts = read("src/lib/customer-accounts.ts");
  const statement = read("src/app/payments/accounts/[id]/statement-movements.tsx");
  assert.match(documents, /AS has_fiscal_invoice/);
  assert.match(documents, /requiresFiscal: Boolean\(reference\.has_fiscal_invoice\)/);
  assert.match(action, /authorizeSaleCreditNote/);
  assert.match(action, /authorizeSaleDebitNote/);
  assert.match(action, /note\.requiresFiscal/);
  assert.match(action, /operationalDocumentId/);
  assert.match(action, /status=error/);
  assert.match(fields, /ajuste fiscal automatico/);
  assert.match(fields, /Registrar y emitir nota/);
  assert.match(fields, /interna porque la venta original fue con remito/);
  assert.match(orders, /document\.fiscal \|\| !document\.hasFiscalDocument/);
  assert.match(accounts, /Nota de credito fiscal #/);
  assert.match(statement, /line\.internalDocumentId && !line\.fiscalDocumentId/);
});

test("el comprobante habitual del cliente es sugerencia y no bloquea solicitar factura", () => {
  const fields = read("src/app/orders/new/order-entry-fields.tsx");
  const ordersPage = read("src/app/orders/page.tsx");
  const fiscal = read("src/lib/fiscal.ts");
  assert.match(fields, /¿Qué comprobante lleva\?/);
  assert.match(fields, /El comprobante habitual es solo una sugerencia/);
  assert.doesNotMatch(ordersPage, /usesFiscalInvoice/);
  assert.match(fiscal, /invoiceSaleOrderDocument\(sale\.customerFiscalCondition\)/);
});
