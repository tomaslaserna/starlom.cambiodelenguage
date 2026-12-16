import { queryWithCompanyContext } from "@/lib/db";
import { currentMonth, monthRange } from "@/lib/month-range";
import { normalizedOrderStatusSql } from "@/lib/order-status";

export type FiscalVatSummary = {
  period: string;
  salesVatDebit: number;
  debitNotesVat: number;
  creditNotesVat: number;
  purchaseVatCredit: number;
  netVatBalance: number;
  fiscalSalesTotal: number;
  purchaseWithVatTotal: number;
};

export type InvoiceCoverageSummary = {
  loaded: number;
  delivered: number;
  invoiced: number;
  pending: number;
};

export async function getInvoiceCoverageSummary(companyId: number): Promise<InvoiceCoverageSummary> {
  const result = await queryWithCompanyContext<{
    loaded: string;
    delivered: string;
    invoiced: string;
    pending: string;
  }>(
    companyId,
    `
      WITH invoice_orders AS (
        SELECT s.*
        FROM sales s
        WHERE s.empresa_id = $1
          AND regexp_replace(lower(BTRIM(COALESCE(s.desired_document, ''))), '[^a-z0-9]+', '', 'g')
            IN ('facturaa', 'facturab', 'facturac')
      ), coverage AS (
        SELECT
          ${normalizedOrderStatusSql("s")} AS order_status,
          (
            COALESCE(s.fiscal_status, 'no_enviado') = 'aprobado'
            AND COALESCE(s.cae, '') <> ''
          ) AS invoiced
        FROM invoice_orders s
      )
      SELECT
        COUNT(*) FILTER (WHERE order_status <> 'cancelado')::text AS loaded,
        COUNT(*) FILTER (WHERE order_status = 'entregado')::text AS delivered,
        COUNT(*) FILTER (WHERE order_status = 'entregado' AND invoiced)::text AS invoiced,
        COUNT(*) FILTER (WHERE order_status = 'entregado' AND NOT invoiced)::text AS pending
      FROM coverage
    `,
    [companyId],
  );
  const row = result.rows[0];
  return {
    loaded: Number(row?.loaded ?? 0),
    delivered: Number(row?.delivered ?? 0),
    invoiced: Number(row?.invoiced ?? 0),
    pending: Number(row?.pending ?? 0),
  };
}

function vatFromGrossSql(amountExpression: string, receiptTypeExpression: string, vatRateExpression: string) {
  return `CASE
    WHEN ${receiptTypeExpression} IN (1, 2, 3, 6, 7, 8)
      AND ${vatRateExpression} = 21
      THEN ${amountExpression} - (${amountExpression} / (1 + (${vatRateExpression} / 100)))
    ELSE 0
  END`;
}

export async function getFiscalVatSummary(companyId: number, selectedPeriod = currentMonth()): Promise<FiscalVatSummary> {
  const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedPeriod) ? selectedPeriod : currentMonth();
  const range = monthRange(period);
  const salesVat = vatFromGrossSql(
    "COALESCE(s.total_amount, 0)",
    "COALESCE(s.fiscal_receipt_type, s.receipt_type, 0)",
    "COALESCE(s.fiscal_vat_rate, 21)",
  );
  const noteVat = vatFromGrossSql(
    "COALESCE(sid.amount, 0)",
    "COALESCE(sid.fiscal_receipt_type, sid.receipt_type, 0)",
    "COALESCE(sid.fiscal_vat_rate, 21)",
  );

  const result = await queryWithCompanyContext<{
    sales_vat_debit: string;
    debit_notes_vat: string;
    credit_notes_vat: string;
    purchase_vat_credit: string;
    fiscal_sales_total: string;
    purchase_with_vat_total: string;
  }>(
    companyId,
    `
      WITH fiscal_sales AS (
        SELECT
          COALESCE(SUM(${salesVat}), 0) AS sales_vat_debit,
          COALESCE(SUM(s.total_amount), 0) AS fiscal_sales_total
        FROM sales s
        WHERE s.empresa_id = $1
          AND COALESCE(s.fiscal_status, 'no_enviado') = 'aprobado'
          AND COALESCE(s.cae, '') NOT IN ('', 'manual')
          AND COALESCE(
            s.fiscal_issue_date,
            (s.fiscal_authorized_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
            s.sale_date
          ) >= $2::date
          AND COALESCE(
            s.fiscal_issue_date,
            (s.fiscal_authorized_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
            s.sale_date
          ) < $3::date
      ),
      fiscal_notes AS (
        SELECT
          COALESCE(SUM(${noteVat}) FILTER (WHERE sid.class_name = 'ND'), 0) AS debit_notes_vat,
          COALESCE(SUM(${noteVat}) FILTER (WHERE sid.class_name = 'NC'), 0) AS credit_notes_vat
        FROM sales_internal_documents sid
        WHERE sid.empresa_id = $1
          AND sid.fiscal = true
          AND COALESCE(sid.fiscal_status, 'no_enviado') = 'aprobado'
          AND COALESCE(sid.cae, '') NOT IN ('', 'manual')
          AND COALESCE(
            sid.fiscal_issue_date,
            (sid.fiscal_authorized_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
            sid.created_at::date
          ) >= $2::date
          AND COALESCE(
            sid.fiscal_issue_date,
            (sid.fiscal_authorized_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date,
            sid.created_at::date
          ) < $3::date
      ),
      reissue_vat AS (
        SELECT
          COALESCE(SUM(d.amount - ROUND(d.amount / 1.21, 2))
            FILTER (WHERE d.kind = 'invoice'), 0) AS sales_vat,
          COALESCE(SUM(d.amount - ROUND(d.amount / 1.21, 2))
            FILTER (WHERE d.kind = 'credit'), 0) AS credit_vat,
          COALESCE(SUM(d.amount) FILTER (WHERE d.kind = 'invoice'), 0) AS sales_total
        FROM starlim_arca.reissues r
        CROSS JOIN LATERAL (VALUES ('credit',r.credit,(r.snapshot->>'total')::numeric),('invoice',r.invoice,COALESCE(r.snapshot->>'replacementTotal',r.snapshot->>'total')::numeric)) d(kind, fiscal_auth, amount)
        WHERE r.company_id = $1
          AND d.fiscal_auth IS NOT NULL
          AND (d.fiscal_auth->>'issueDate')::date >= $2::date
          AND (d.fiscal_auth->>'issueDate')::date < $3::date
      ),
      purchase_vat AS (
        SELECT
          COALESCE(SUM(
            CASE
              WHEN COALESCE(p.tax_mode, 'con_iva') = 'sin_iva' THEN 0
              WHEN COALESCE(p.vat_rate, 0) <= 0 THEN 0
              ELSE p.total_amount - (p.total_amount / (1 + (p.vat_rate / 100)))
            END
          ), 0) AS purchase_vat_credit,
          COALESCE(SUM(p.total_amount) FILTER (
            WHERE COALESCE(p.tax_mode, 'con_iva') = 'con_iva'
              AND COALESCE(p.vat_rate, 0) > 0
          ), 0) AS purchase_with_vat_total
        FROM purchases p
        WHERE p.empresa_id = $1
          AND p.status <> 'cancelada'
          AND p.purchase_date >= $2::date
          AND p.purchase_date < $3::date
      )
      SELECT
        (fiscal_sales.sales_vat_debit + reissue_vat.sales_vat)::text AS sales_vat_debit,
        fiscal_notes.debit_notes_vat::text,
        (fiscal_notes.credit_notes_vat + reissue_vat.credit_vat)::text AS credit_notes_vat,
        purchase_vat.purchase_vat_credit::text,
        (fiscal_sales.fiscal_sales_total + reissue_vat.sales_total)::text AS fiscal_sales_total,
        purchase_vat.purchase_with_vat_total::text
      FROM fiscal_sales, fiscal_notes, reissue_vat, purchase_vat
    `,
    [companyId, range.start, range.endExclusive],
  );

  const row = result.rows[0];
  const salesVatDebit = Number(row?.sales_vat_debit ?? 0);
  const debitNotesVat = Number(row?.debit_notes_vat ?? 0);
  const creditNotesVat = Number(row?.credit_notes_vat ?? 0);
  const purchaseVatCredit = Number(row?.purchase_vat_credit ?? 0);

  return {
    period,
    salesVatDebit,
    debitNotesVat,
    creditNotesVat,
    purchaseVatCredit,
    netVatBalance: salesVatDebit + debitNotesVat - creditNotesVat - purchaseVatCredit,
    fiscalSalesTotal: Number(row?.fiscal_sales_total ?? 0),
    purchaseWithVatTotal: Number(row?.purchase_with_vat_total ?? 0),
  };
}

export async function readFiscalVatSummaryIfAvailable(companyId: number, selectedPeriod = currentMonth()): Promise<FiscalVatSummary | null> {
  const readiness = await queryWithCompanyContext<{ ready: boolean }>(companyId, `
    SELECT
      to_regclass('public.sales') IS NOT NULL
      AND to_regclass('public.sales_internal_documents') IS NOT NULL
      AND to_regclass('public.purchases') IS NOT NULL
      AND to_regclass('starlim_arca.reissues') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM (VALUES
          ('public','sales','fiscal_vat_rate'),
          ('public','sales','fiscal_issue_date'),
          ('public','sales','fiscal_authorized_at'),
          ('public','sales_internal_documents','fiscal_vat_rate'),
          ('public','sales_internal_documents','fiscal_issue_date'),
          ('public','sales_internal_documents','fiscal_authorized_at'),
          ('public','purchases','tax_mode'),
          ('public','purchases','vat_rate')
        ) AS required(table_schema, table_name, column_name)
        WHERE NOT EXISTS (
          SELECT 1 FROM information_schema.columns actual
          WHERE actual.table_schema=required.table_schema
            AND actual.table_name=required.table_name
            AND actual.column_name=required.column_name
        )
      ) AS ready
  `);
  return readiness.rows[0]?.ready ? getFiscalVatSummary(companyId, selectedPeriod) : null;
}
