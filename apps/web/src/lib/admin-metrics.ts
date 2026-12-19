import { stockMovementDeltaSql } from "@/lib/stock-balance-sql";
import { readCostObligations, type CostObligation } from "@/lib/cost-obligations-core";
import { localDateIso } from "@/lib/timezone";
import { validCustomerPaymentSql } from "@/lib/treasury-read";
import { queryWithCompanyContext, withCompanyContext } from "@/lib/db";
import { activeAccountMovementWhereSql } from "@/lib/accounts";
import { fillYearMonths, type MonthlyPoint } from "@/lib/metrics-series";
import { currentMonth, monthRange, shiftMonthKey } from "@/lib/month-range";
import { normalizedOrderStatusSql } from "@/lib/order-status";
import { periodBounds, type Period } from "@/lib/period-range";
import { canonicalSalesSourceSql } from "@/lib/sales-source-sql";
import { netSalesAmountSql } from "@/lib/sales-vat";
import { payrollDuplicateEmployeeSql, projectedOperatingCostSql, salaryCostSql } from "@/lib/operating-cost-source";
import { readMonthlyCostAdjustment } from "@/lib/monthly-cost-aggregates";
import { monthlyCostAdjustment, monthlyPayrollPayables } from "@/lib/monthly-cost-ledger";
import { openSupplierPurchaseSql, supplierSpendableCentsSql } from "@/lib/supplier-payments-core";

function monthBounds(date = new Date()) {
  const month = currentMonth(date);
  const range = monthRange(month);

  return {
    currentStart: range.start,
    nextStart: range.endExclusive,
    previousStart: monthRange(shiftMonthKey(month, -1)).start,
  };
}

function percentDelta(current: number, previous: number) {
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

type AdminMetrics = {
  period: ReturnType<typeof monthBounds>;
  sales: {
    current: number;
    previous: number;
    deltaPercent: number | null;
    grossCurrent: number;
    grossPrevious: number;
  };
  collections: { current: number; previous: number; deltaPercent: number | null };
  margin: { grossCost: number; grossProfit: number; operatingCosts: number; scheduledCosts: number; payrollCosts: number; operatingResult: number };
  missingCostSales: number;
  stock: { value: number; units: number; products: number; missingCosts: number };
  purchases: { current: number; openTotal: number };
  receivables: { openTotal: number };
};

// Kept as a compatibility hook for existing mutation paths. Administration
// deliberately reads fresh financial data on every request.
export function invalidateAdminMetricsCache(companyId: number) {
  void companyId;
}

export async function getAdminMetrics(companyId: number, period?: Period): Promise<AdminMetrics> {
  const bounds = period ? periodBounds(period) : monthBounds();
  return loadAdminMetrics(companyId, bounds);
}

function receivablesCtes(companyParam: "$1" | "$4") {
  return `
      customer_balances AS (
        SELECT cam.client_id, COALESCE(SUM(cam.debit),0) - COALESCE(SUM(cam.credit),0) AS balance
        FROM current_account_movements cam
        LEFT JOIN sales account_sale
          ON account_sale.id = cam.sale_id AND account_sale.empresa_id = cam.empresa_id
        WHERE cam.empresa_id = ${companyParam}
          AND cam.entity_type = 'cliente'
          AND cam.client_id IS NOT NULL
          AND ${activeAccountMovementWhereSql("cam", "account_sale")}
        GROUP BY cam.client_id
      ),
      open_sales AS (
        SELECT COALESCE(SUM(ROUND(balance,2)) FILTER (WHERE balance > 0.005),0) AS open_sales_total
        FROM customer_balances
      )
  `;
}

function stockCte(companyParam: "$1" | "$4") {
  return `
      stock AS (
        SELECT COALESCE(SUM(current_stock * COALESCE(cost, 0)) FILTER (WHERE current_stock > 0), 0) AS stock_value,
               COALESCE(SUM(current_stock) FILTER (WHERE current_stock > 0), 0) AS stock_units,
               COUNT(*) FILTER (WHERE current_stock <= 0) AS stock_products,
               COUNT(*) FILTER (WHERE current_stock > 0 AND COALESCE(cost,0) <= 0) AS stock_missing_costs
        FROM (
          SELECT p.id, p.cost,
                 COALESCE(SUM(
                   ${stockMovementDeltaSql("sm")}
                 ), 0) AS current_stock
          FROM products p
          LEFT JOIN stock_movements sm ON sm.product_id = p.id AND sm.empresa_id = p.empresa_id
          WHERE p.empresa_id = ${companyParam} AND p.active = true
          GROUP BY p.id, p.cost
        ) product_stock
      )
  `;
}

export async function getAdministrationPositionMetrics(companyId: number): Promise<Pick<AdminMetrics, "stock" | "receivables">> {
  const result = await queryWithCompanyContext<{
    stock_value: string;
    stock_units: string;
    stock_products: string;
    stock_missing_costs: string;
    open_sales_total: string;
  }>(companyId, `
    WITH ${receivablesCtes("$1")}, ${stockCte("$1")}
    SELECT ROUND(stock_value::numeric,2)::text AS stock_value, stock_units::text, stock_products::text, stock_missing_costs::text,
           ROUND(open_sales_total::numeric,2)::text AS open_sales_total
    FROM open_sales, stock
  `, [companyId]);
  const row = result.rows[0];
  return {
    stock: {
      value: Number(row.stock_value),
      units: Number(row.stock_units),
      products: Number(row.stock_products),
      missingCosts: Number(row.stock_missing_costs),
    },
    receivables: { openTotal: Number(row.open_sales_total) },
  };
}

export async function getManagerialResultMetrics(companyId: number, period: Period): Promise<Pick<AdminMetrics, "sales" | "margin">> {
  const { sales, margin } = await loadAdminMetrics(companyId, periodBounds(period), false);
  return { sales, margin };
}

async function loadAdminMetrics(companyId: number, bounds = monthBounds(), includePosition = true): Promise<AdminMetrics> {
  const readAdjustment = includePosition ? monthlyCostAdjustment : readMonthlyCostAdjustment;
  const adjustment = await readAdjustment(companyId, bounds.currentStart, bounds.nextStart);
  const result = await queryWithCompanyContext<{
    sales_current: string;
    sales_previous: string;
    sales_current_gross: string;
    sales_previous_gross: string;
    collections_current: string;
    collections_previous: string;
    gross_cost_current: string;
    gross_cost_previous: string;
    stock_value: string;
    stock_units: string;
    stock_products: string;
    stock_missing_costs: string;
    missing_cost_sales: string;
    operating_costs_current: string;
    scheduled_costs_current: string;
    payroll_costs_current: string;
    purchases_current: string;
    open_sales_total: string;
    open_purchases_total: string;
  }>(
    companyId,
    `
      WITH sales_events AS (
        SELECT s.id AS sale_id, s.sale_date AS event_date,
               (s.source_cost_amount IS NOT NULL OR line_totals.cost_known) AS cost_known,
               COALESCE(s.source_net_amount, ${netSalesAmountSql("s.total_amount", "s")}) AS net_amount,
               s.total_amount AS gross_amount,
               COALESCE(s.source_cost_amount, line_totals.item_cost, 0) AS cost_amount
        FROM sales s
        LEFT JOIN LATERAL (
          -- The historical snapshot migration filled unknown unit costs with zero.
          SELECT COUNT(*) > 0 AND bool_and(COALESCE(si.unit_cost_snapshot, p.cost, 0) > 0) AS cost_known,
                 COALESCE(SUM(si.quantity * COALESCE(si.unit_cost_snapshot, p.cost, 0)), 0) AS item_cost
          FROM sale_items si
          LEFT JOIN products p ON p.id = si.product_id AND p.empresa_id = si.empresa_id
          WHERE si.sale_id = s.id AND si.empresa_id = s.empresa_id
        ) line_totals ON true
        WHERE s.empresa_id = $4
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'

        UNION ALL

        SELECT s.id AS sale_id, sid.issue_date AS event_date, note_cost.cost_known,
               ${netSalesAmountSql("CASE WHEN sid.class_name = 'ND' THEN sid.amount ELSE -sid.amount END", "s")} AS net_amount,
               CASE WHEN sid.class_name = 'ND' THEN sid.amount ELSE -sid.amount END AS gross_amount,
               CASE WHEN sid.class_name = 'ND' THEN note_cost.item_cost ELSE -note_cost.item_cost END AS cost_amount
        FROM sales_internal_documents sid
        JOIN sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
        LEFT JOIN LATERAL (
          SELECT COUNT(*) > 0 AND bool_and(COALESCE(item.cost,0) > 0 AND entry->>'quantity' IS NOT NULL) AS cost_known,
                 COALESCE(SUM((entry->>'quantity')::numeric * COALESCE(item.cost,0)),0) AS item_cost
          FROM jsonb_array_elements(sid.detail_json) entry
          LEFT JOIN products p
            ON p.id = NULLIF(entry->>'id', '')::uuid
           AND p.empresa_id = sid.empresa_id
          CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(entry->>'unitCost','')::numeric,
            (SELECT MAX(original.unit_cost_snapshot) FROM sale_items original
              WHERE original.sale_id=s.id AND original.empresa_id=s.empresa_id
                AND original.product_id=NULLIF(entry->>'id','')::uuid), p.cost) AS cost) item
        ) note_cost ON true
        WHERE sid.empresa_id = $4
          AND (sid.fiscal = false OR sid.operational_document_id IS NULL)
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'
      ),
      sales_summary AS (
        SELECT
          COUNT(DISTINCT sale_id) FILTER (WHERE event_date >= $2 AND event_date < $3 AND NOT cost_known) AS missing_cost_sales,
          COALESCE(SUM(net_amount) FILTER (WHERE event_date >= $2 AND event_date < $3), 0) AS sales_current,
          COALESCE(SUM(net_amount) FILTER (WHERE event_date >= $1 AND event_date < $2), 0) AS sales_previous,
          COALESCE(SUM(gross_amount) FILTER (WHERE event_date >= $2 AND event_date < $3), 0) AS sales_current_gross,
          COALESCE(SUM(gross_amount) FILTER (WHERE event_date >= $1 AND event_date < $2), 0) AS sales_previous_gross,
          COALESCE(SUM(cost_amount) FILTER (WHERE event_date >= $2 AND event_date < $3), 0) AS gross_cost_current,
          COALESCE(SUM(cost_amount) FILTER (WHERE event_date >= $1 AND event_date < $2), 0) AS gross_cost_previous
        FROM sales_events
      ),
      ${includePosition ? `
        ${receivablesCtes('$4')},
      payments_summary AS (
        SELECT
          COALESCE(SUM(amount) FILTER (
            WHERE payment_date >= $2 AND payment_date < $3
              AND ${validCustomerPaymentSql('payments')} AND payment_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
          ), 0) AS collections_current,
          COALESCE(SUM(amount) FILTER (
            WHERE payment_date >= $1 AND payment_date < $2
              AND ${validCustomerPaymentSql('payments')} AND payment_date <= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
          ), 0) AS collections_previous
        FROM payments
        WHERE empresa_id = $4
      ),
        ${stockCte('$4')},
      ` : ''}
      operating AS (
        SELECT COALESCE(SUM(c.monto), 0) AS operating_costs_current
        FROM costos_operativos c
        LEFT JOIN admin_operating_cost_month_status monthly
          ON monthly.empresa_id = c.empresa_id
         AND monthly.cost_id = c.id
         AND monthly.month = $2::date
        WHERE c.empresa_id = $4
          AND c.active = true
          AND ${payrollDuplicateEmployeeSql("c")} IS NULL
          AND c.start_month <= $2::date
          AND (c.duration_months IS NULL OR c.start_month + make_interval(months => c.duration_months) > $2::date)
          AND COALESCE(monthly.included, CASE WHEN c.duration_months IS NULL THEN c.start_month = $2::date ELSE true END)
      ),
      salaries AS (
        SELECT COALESCE(
          SUM(
            sueldo_mensual
            + CASE WHEN COALESCE(aguinaldo_aplica, TRUE) THEN sueldo_mensual / 12 ELSE 0 END
            + sueldo_mensual * (COALESCE(cargas_pct, 0) / 100)
          ),
          0
        ) AS salaries_current
        FROM admin_sueldos_config
        WHERE empresa_id = $4 AND activo = TRUE
      )
      ${includePosition ? `,
      purchases AS (
        SELECT COALESCE(SUM(total_amount) FILTER (WHERE purchase_date >= $2 AND purchase_date < $3), 0) AS purchases_current,
               COALESCE(SUM(GREATEST(total_amount - COALESCE(paid_amount, 0), 0)) FILTER (
                 WHERE status <> 'cancelada'
               ), 0) AS open_purchases_total
        FROM purchases
        WHERE empresa_id = $4
      )
      ` : ''}
      SELECT ROUND(sales_current::numeric,2)::text AS sales_current, ROUND(sales_previous::numeric,2)::text AS sales_previous,
             sales_current_gross::text, sales_previous_gross::text,
             ${includePosition ? 'collections_current::text, collections_previous::text,' : ''}
             ROUND(gross_cost_current::numeric,2)::text AS gross_cost_current, ROUND(gross_cost_previous::numeric,2)::text AS gross_cost_previous,
             missing_cost_sales::text,
             ROUND(operating_costs_current + salaries_current + $5::numeric + $6::numeric,2)::text AS operating_costs_current,
             ROUND(operating_costs_current + $5::numeric,2)::text AS scheduled_costs_current,
             ROUND(salaries_current + $6::numeric,2)::text AS payroll_costs_current
             ${includePosition ? `,
               ROUND(stock_value::numeric,2)::text AS stock_value, stock_units::text, stock_products::text, stock_missing_costs::text,
               purchases_current::text, ROUND(open_sales_total::numeric,2)::text AS open_sales_total, open_purchases_total::text
             ` : ""}
      FROM sales_summary, operating, salaries${includePosition ? ", open_sales, payments_summary, stock, purchases" : ""}
    `,
    [bounds.previousStart, bounds.currentStart, bounds.nextStart, companyId, adjustment.expenses, adjustment.salaries],
  );

  const row = result.rows[0];
  const salesCurrent = Number(row.sales_current);
  const salesPrevious = Number(row.sales_previous);
  const grossCostCurrent = Number(row.gross_cost_current);
  const operatingCosts = Number(row.operating_costs_current);

  return {
    period: bounds,
    missingCostSales: Number(row.missing_cost_sales),
    sales: {
      current: salesCurrent,
      previous: salesPrevious,
      deltaPercent: percentDelta(salesCurrent, salesPrevious),
      grossCurrent: Number(row.sales_current_gross),
      grossPrevious: Number(row.sales_previous_gross),
    },
    collections: {
      current: Number(row.collections_current ?? 0),
      previous: Number(row.collections_previous ?? 0),
      deltaPercent: percentDelta(Number(row.collections_current ?? 0), Number(row.collections_previous ?? 0)),
    },
    margin: {
      grossCost: grossCostCurrent,
      grossProfit: salesCurrent - grossCostCurrent,
      operatingCosts,
      scheduledCosts: Number(row.scheduled_costs_current),
      payrollCosts: Number(row.payroll_costs_current),
      operatingResult: salesCurrent - grossCostCurrent - operatingCosts,
    },
    stock: {
      value: Number(row.stock_value ?? 0),
      units: Number(row.stock_units ?? 0),
      products: Number(row.stock_products ?? 0),
      missingCosts: Number(row.stock_missing_costs ?? 0),
    },
    purchases: {
      current: Number(row.purchases_current ?? 0),
      openTotal: Number(row.open_purchases_total ?? 0),
    },
    receivables: {
      openTotal: Number(row.open_sales_total ?? 0),
    },
  };
}

export async function getEarliestSalesMonth(companyId: number): Promise<string> {
  const result = await queryWithCompanyContext<{ month_key: string | null }>(
    companyId,
    `SELECT to_char(MIN(event_date), 'YYYY-MM') AS month_key
       FROM (
         SELECT s.sale_date AS event_date
         FROM sales s
         WHERE s.empresa_id = $1 AND ${canonicalSalesSourceSql("s")}
         UNION ALL
         SELECT sid.issue_date
         FROM sales_internal_documents sid
         JOIN sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
         WHERE sid.empresa_id = $1
           AND (sid.fiscal = false OR sid.operational_document_id IS NULL)
           AND ${canonicalSalesSourceSql("s")}
       ) events`,
    [companyId],
  );
  return result.rows[0]?.month_key ?? currentMonth(new Date());
}

export async function getMonthlySeries(companyId: number, year: string): Promise<MonthlyPoint[]> {
  const start = `${year}-01-01`;
  const nextYearStart = `${Number(year) + 1}-01-01`;
  const result = await queryWithCompanyContext<{
    month_key: string;
    facturacion: string;
    ganancia_bruta: string;
  }>(
    companyId,
    `
      WITH ventas AS (
        SELECT to_char(s.sale_date, 'YYYY-MM') AS month_key,
               COALESCE(s.source_net_amount, ${netSalesAmountSql("s.total_amount", "s")}) AS neto,
               COALESCE(s.source_cost_amount, line_totals.item_cost, 0) AS costo
        FROM sales s
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(dv.quantity * COALESCE(dv.unit_cost_snapshot, p.cost, 0)), 0) AS item_cost
          FROM sale_items dv
          LEFT JOIN products p ON p.id = dv.product_id AND p.empresa_id = dv.empresa_id
          WHERE dv.sale_id = s.id AND dv.empresa_id = s.empresa_id
        ) line_totals ON true
        WHERE s.empresa_id = $1
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'
          AND s.sale_date >= $2 AND s.sale_date < $3

        UNION ALL

        SELECT to_char(sid.issue_date, 'YYYY-MM') AS month_key,
               ${netSalesAmountSql("CASE WHEN sid.class_name = 'ND' THEN sid.amount ELSE -sid.amount END", "s")} AS neto,
               CASE WHEN sid.class_name = 'ND' THEN note_cost.item_cost ELSE -note_cost.item_cost END AS costo
        FROM sales_internal_documents sid
        JOIN sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM((entry->>'quantity')::numeric * COALESCE(
            NULLIF(entry->>'unitCost', '')::numeric,
            (SELECT MAX(original.unit_cost_snapshot)
               FROM sale_items original
              WHERE original.sale_id = s.id
                AND original.empresa_id = s.empresa_id
                AND original.product_id = NULLIF(entry->>'id', '')::uuid),
            p.cost,
            0
          )), 0) AS item_cost
          FROM jsonb_array_elements(sid.detail_json) entry
          LEFT JOIN products p
            ON p.id = NULLIF(entry->>'id', '')::uuid
           AND p.empresa_id = sid.empresa_id
        ) note_cost ON true
        WHERE sid.empresa_id = $1
          AND (sid.fiscal = false OR sid.operational_document_id IS NULL)
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'
          AND sid.issue_date >= $2 AND sid.issue_date < $3
      )
      SELECT month_key,
             COALESCE(SUM(neto), 0)::text AS facturacion,
             COALESCE(SUM(neto - costo), 0)::text AS ganancia_bruta
      FROM ventas
      GROUP BY month_key
    `,
    [companyId, start, nextYearStart],
  );
  const byKey = new Map(
    result.rows.map((row) => [
      row.month_key,
      { facturacion: Number(row.facturacion), gananciaBruta: Number(row.ganancia_bruta) },
    ]),
  );
  return fillYearMonths(year, byKey);
}

export type AccumulatedOperatingResult = {
  startMonth: string;
  endMonth: string;
  months: number;
  netSales: number;
  grossCost: number;
  grossProfit: number;
  operatingCosts: number;
  operatingResult: number;
};

export async function getAccumulatedOperatingResult(
  companyId: number,
  throughMonth: string,
): Promise<AccumulatedOperatingResult> {
  const range = monthRange(throughMonth);
  const result = await queryWithCompanyContext<{
    start_month: string;
    months: string;
    net_sales: string;
    gross_cost: string;
    operating_costs: string;
  }>(
    companyId,
    `
      WITH sales_events AS (
        SELECT s.sale_date AS event_date,
               COALESCE(s.source_net_amount, ${netSalesAmountSql("s.total_amount", "s")}) AS net_amount,
               COALESCE(s.source_cost_amount, line_totals.item_cost, 0) AS cost_amount
        FROM sales s
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM(si.quantity * COALESCE(si.unit_cost_snapshot, p.cost, 0)), 0) AS item_cost
          FROM sale_items si
          LEFT JOIN products p ON p.id = si.product_id AND p.empresa_id = si.empresa_id
          WHERE si.sale_id = s.id AND si.empresa_id = s.empresa_id
        ) line_totals ON true
        WHERE s.empresa_id = $1
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'
          AND s.sale_date < $3::date

        UNION ALL

        SELECT sid.issue_date AS event_date,
               ${netSalesAmountSql("CASE WHEN sid.class_name = 'ND' THEN sid.amount ELSE -sid.amount END", "s")} AS net_amount,
               CASE WHEN sid.class_name = 'ND' THEN note_cost.item_cost ELSE -note_cost.item_cost END AS cost_amount
        FROM sales_internal_documents sid
        JOIN sales s ON s.id = sid.sale_id AND s.empresa_id = sid.empresa_id
        LEFT JOIN LATERAL (
          SELECT COALESCE(SUM((entry->>'quantity')::numeric * COALESCE(
            NULLIF(entry->>'unitCost', '')::numeric,
            (SELECT MAX(original.unit_cost_snapshot)
               FROM sale_items original
              WHERE original.sale_id = s.id
                AND original.empresa_id = s.empresa_id
                AND original.product_id = NULLIF(entry->>'id', '')::uuid),
            p.cost,
            0
          )), 0) AS item_cost
          FROM jsonb_array_elements(sid.detail_json) entry
          LEFT JOIN products p
            ON p.id = NULLIF(entry->>'id', '')::uuid
           AND p.empresa_id = sid.empresa_id
        ) note_cost ON true
        WHERE sid.empresa_id = $1
          AND (sid.fiscal = false OR sid.operational_document_id IS NULL)
          AND ${canonicalSalesSourceSql("s")}
          AND ${normalizedOrderStatusSql("s")} = 'entregado'
          AND sid.issue_date < $3::date
      ),
      first_period AS (
        SELECT COALESCE(date_trunc('month', MIN(event_date))::date, $2::date) AS start_month
        FROM sales_events
      ),
      months AS (
        SELECT generate_series(first_period.start_month, $2::date, INTERVAL '1 month')::date AS month_start
        FROM first_period
      ),
      sales_by_month AS (
        SELECT date_trunc('month', event_date)::date AS month_start,
               COALESCE(SUM(net_amount), 0) AS net_sales,
               COALESCE(SUM(cost_amount), 0) AS gross_cost
        FROM sales_events
        CROSS JOIN first_period
        WHERE event_date >= first_period.start_month
        GROUP BY date_trunc('month', event_date)::date
      ),
      salaries AS (
        SELECT COALESCE(
          SUM(
            sueldo_mensual
            + CASE WHEN COALESCE(aguinaldo_aplica, TRUE) THEN sueldo_mensual / 12 ELSE 0 END
            + sueldo_mensual * (COALESCE(cargas_pct, 0) / 100)
          ),
          0
        ) AS monthly_total
        FROM admin_sueldos_config
        WHERE empresa_id = $1 AND activo = TRUE
      ),
      costs_by_month AS (
        SELECT m.month_start,
               COALESCE((
                 SELECT SUM(c.monto)
                 FROM costos_operativos c
                 LEFT JOIN admin_operating_cost_month_status monthly
                   ON monthly.empresa_id = c.empresa_id
                  AND monthly.cost_id = c.id
                  AND monthly.month = m.month_start
                 WHERE c.empresa_id = $1
                   AND c.active = TRUE
                   AND ${payrollDuplicateEmployeeSql("c")} IS NULL
                   AND c.start_month <= m.month_start
                   AND (c.duration_months IS NULL OR c.start_month + make_interval(months => c.duration_months) > m.month_start)
                   AND COALESCE(monthly.included, CASE WHEN c.duration_months IS NULL THEN c.start_month = m.month_start ELSE TRUE END)
               ), 0) + salaries.monthly_total AS operating_costs
        FROM months m
        CROSS JOIN salaries
      )
      SELECT to_char(MIN(months.month_start), 'YYYY-MM') AS start_month,
             COUNT(*)::text AS months,
             COALESCE(SUM(sales_by_month.net_sales), 0)::text AS net_sales,
             COALESCE(SUM(sales_by_month.gross_cost), 0)::text AS gross_cost,
             COALESCE(SUM(costs_by_month.operating_costs), 0)::text AS operating_costs
      FROM months
      LEFT JOIN sales_by_month USING (month_start)
      LEFT JOIN costs_by_month USING (month_start)
    `,
    [companyId, range.start, range.endExclusive],
  );

  const row = result.rows[0];
  const netSales = Number(row?.net_sales ?? 0);
  const grossCost = Number(row?.gross_cost ?? 0);
  const costAdjustment = await readMonthlyCostAdjustment(companyId, `${row?.start_month ?? throughMonth}-01`, range.endExclusive);
  const operatingCosts = Number(row?.operating_costs ?? 0)+costAdjustment.total;

  return {
    startMonth: row?.start_month ?? throughMonth,
    endMonth: throughMonth,
    months: Number(row?.months ?? 1),
    netSales,
    grossCost,
    grossProfit: netSales - grossCost,
    operatingCosts,
    operatingResult: netSales - grossCost - operatingCosts,
  };
}

type ContractLink = {
  obligationId: string; contractId: string; installmentId: string; installmentNumber: number;
  counterparty: string; plannedAccountId: string | null;
};

type PayableSourceRow = {
  id: string | number; provider: string; concept: string; total: number; paid: number; balance: number;
  date: string | null; status: string; scheduledAmount: number; scheduledDate: string | null; source: string;
  costId?: string; accountId?: string; currency?: string | null; sourceObligationId?: string | null; amountUnknown?: boolean;
  contractId?: string; installmentId?: string; installmentNumber?: number;
};

export async function getAccountsPayable(
  companyId: number,
  today = localDateIso(),
  dailyCosts?: CostObligation[],
  { includeSalaries = true, includeContracts = true }: { includeSalaries?: boolean; includeContracts?: boolean } = {},
) {
  const schedules = await queryWithCompanyContext<{ available: boolean; cost_obligations_available: boolean; cost_reversals_available: boolean; instrument_links: boolean; ledger: boolean; contracts: boolean }>(companyId,
    `SELECT to_regclass('public.admin_supplier_payment_operations') IS NOT NULL AS available,
            to_regclass('public.admin_cost_obligations') IS NOT NULL AS cost_obligations_available,
            to_regclass('public.admin_cost_payment_reversals') IS NOT NULL AS cost_reversals_available,
            to_regclass('public.admin_contract_installments') IS NOT NULL
              AND to_regclass('public.admin_contracts') IS NOT NULL AS contracts,
            (SELECT count(*)=2 FROM information_schema.columns WHERE table_schema='public'
              AND table_name='admin_outgoing_echeqs' AND column_name IN ('source_type','source_id')) AS instrument_links,
            to_regclass('public.admin_monthly_cost_ledger') IS NOT NULL AS ledger`, [], {cache:false});
  const hasLedger = schedules.rows[0].ledger;
  const purchases = await queryWithCompanyContext<{
    id: string;
    provider: string;
    concept: string;
    total: string;
    paid: string;
    balance: string;
    date: string | null;
    status: string;
    scheduled_amount: string;
    scheduled_date: string | null;
  }>(
    companyId,
    `
      SELECT p.id,
             COALESCE(s.display_name, 'Compra #' || p.id::text) AS provider,
             COALESCE(p.description, 'Compra pendiente') AS concept,
             p.total_amount::text AS total,
             COALESCE(p.paid_amount, 0)::text AS paid,
             (${supplierSpendableCentsSql}/100)::text AS balance,
             CASE WHEN $2::boolean THEN p.due_date ELSE COALESCE(p.due_date, p.purchase_date) END::text AS date,
             p.status AS status,
             COALESCE(scheduled.scheduled_amount, 0)::text AS scheduled_amount,
             scheduled.scheduled_date
      FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id AND s.empresa_id = p.empresa_id
      LEFT JOIN LATERAL (
 SELECT COALESCE(SUM(amount),0) AS scheduled_amount,MIN(date) AS scheduled_date FROM (
 SELECT COALESCE(NULLIF(req.metadata->>'amount','')::numeric,req.monto,0) AS amount,NULLIF(req.metadata->>'date','') AS date
 FROM app_solicitudes req WHERE req.empresa_id=p.empresa_id AND req.estado='pendiente'
 AND req.metadata->>'action'='supplier_payment' AND req.metadata->>'purchaseId'=p.id::text
 ${schedules.rows[0].available ? `UNION ALL
 SELECT (o.amount_cents-o.paid_cents)::numeric/100,o.due_date::text FROM admin_supplier_payment_operations o
 WHERE o.empresa_id=p.empresa_id AND o.purchase_id=p.id AND o.intent='schedule' AND o.paid_cents<o.amount_cents` : ''}
 ) plans
 ) scheduled ON true
      WHERE p.empresa_id = $1
        AND ${openSupplierPurchaseSql}
      ORDER BY COALESCE(p.due_date, p.purchase_date) ASC NULLS LAST, p.created_at ASC
    `,
    [companyId, dailyCosts !== undefined],
  );

  const issuedCheques = await queryWithCompanyContext<{
    id: string;
    provider: string;
    concept: string;
    balance: string;
    date: string;
    status: string;
    cheque_status: string;
    account_id: string;
    currency: string | null;
    source_id: string | null;
    beneficiary: string;
  }>(
    companyId,
    `SELECT cheque.id::text, account.name AS provider, cheque.account_id::text,
            COALESCE(to_jsonb(cheque)->>'currency', account.currency) AS currency,
            cheque.beneficiary,
            CASE WHEN to_jsonb(cheque)->>'source_type' = 'cost_obligation'
              THEN to_jsonb(cheque)->>'source_id' END AS source_id,
            cheque.status AS cheque_status,
            'Débito E-cheq ' || cheque.cheque_number || ' · ' || cheque.beneficiary AS concept,
            cheque.amount::text AS balance, cheque.due_date::text AS date,
            CASE cheque.status WHEN 'accepted' THEN 'Aceptado' ELSE 'Emitido' END AS status
       FROM admin_outgoing_echeqs cheque
       LEFT JOIN admin_treasury_accounts account
         ON account.id = cheque.account_id AND account.empresa_id = cheque.empresa_id
      WHERE cheque.empresa_id = $1 AND (cheque.status IN ('issued', 'accepted')
        OR ($2::boolean AND to_jsonb(cheque)->>'source_id' IS NOT NULL))
        ${schedules.rows[0].instrument_links && schedules.rows[0].cost_obligations_available ? "" :
          "AND to_jsonb(cheque)->>'source_type' IS NULL AND to_jsonb(cheque)->>'source_id' IS NULL"}
        ${!includeContracts && schedules.rows[0].contracts ? `AND NOT EXISTS (
          SELECT 1 FROM admin_contract_installments i
          WHERE i.empresa_id=cheque.empresa_id AND to_jsonb(cheque)->>'source_type'='cost_obligation' AND i.obligation_id::text=to_jsonb(cheque)->>'source_id'
        )` : ""}
        ${!includeSalaries && schedules.rows[0].cost_obligations_available ? `AND NOT EXISTS (
          SELECT 1 FROM admin_cost_obligations linked
          WHERE linked.empresa_id = cheque.empresa_id
            AND to_jsonb(cheque)->>'source_type' = 'cost_obligation'
            AND linked.id = (to_jsonb(cheque)->>'source_id')::uuid
            AND ${salaryCostSql("linked.cost_id", hasLedger)}
        )` : ""}`,
    [companyId, dailyCosts !== undefined],
    { cache: includeSalaries },
  );

  const monthNow = monthRange(today.slice(0, 7));
  const currentStart = monthNow.start;
  const nextStart = monthNow.endExclusive;

  const salaries = includeSalaries ? await queryWithCompanyContext<{
    id: string;
    employee: string;
    monthly: string;
    bonus: string;
    charges: string;
    paid: string;
  }>(
    companyId,
    `
      SELECT c.id,
             COALESCE(p.full_name, p.username, c.employee_name, 'Empleado #' || c.id::text) AS employee,
             c.sueldo_mensual::text AS monthly,
             CASE WHEN COALESCE(c.aguinaldo_aplica, TRUE) THEN (c.sueldo_mensual / 12)::text ELSE '0' END AS bonus,
             (c.sueldo_mensual * (COALESCE(c.cargas_pct, 0) / 100))::text AS charges,
             COALESCE(SUM(m.monto) FILTER (
               WHERE m.periodo >= $2 AND m.periodo < $3 AND m.tipo IN ('pago','retiro')
             ), 0)::text AS paid
      FROM admin_sueldos_config c
      LEFT JOIN profiles p ON p.id = c.profile_id
      LEFT JOIN admin_sueldo_movimientos m
        ON m.empresa_id = c.empresa_id AND c.profile_id IS NOT NULL AND m.profile_id = c.profile_id
      WHERE c.empresa_id = $1 AND c.activo = TRUE
      GROUP BY c.id, c.profile_id, p.full_name, p.username, c.employee_name, c.sueldo_mensual,
               c.aguinaldo_aplica, c.cargas_pct
      ORDER BY employee ASC
    `,
    [companyId, currentStart, nextStart],
  ) : { rows: [] };

  const taxes = await queryWithCompanyContext<{
    id: number;
    provider: string;
    concept: string;
    balance: string;
    date: string | null;
    status: string;
    total: string;
    paid: string;
  }>(
    companyId,
    `
      SELECT tax.id,
             'AFIP / Contador' AS provider,
             impuesto || ' - periodo ' || periodo::text AS concept,
             NULLIF(GREATEST(monto_estimado-COALESCE(paid.amount,0),0),0)::text AS balance,
             monto_estimado::text AS total, COALESCE(paid.amount,0)::text AS paid,
             vencimiento::text AS date,
             estado AS status
      FROM admin_obligaciones_fiscales tax
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(movement.amount),0) AS amount FROM admin_treasury_movements movement
         WHERE movement.empresa_id=tax.empresa_id AND movement.source_type='impuesto_payment'
           AND split_part(movement.source_id,':',1)=tax.id::text
      ) paid ON true
      WHERE tax.empresa_id = $1
        AND estado IN ('pendiente','vencido','revisar')
        AND (monto_estimado-COALESCE(paid.amount,0) > 0 OR ($2::boolean AND COALESCE(monto_estimado,0)=0))
      ORDER BY vencimiento ASC, tax.id ASC
    `,
    [companyId, dailyCosts !== undefined],
  );

  const projectedServices = await queryWithCompanyContext<{
    id: number;
    manual: boolean;
    provider: string;
    concept: string;
    balance: string;
    date: string | null;
    status: string;
    total: string;
    paid: string;
  }>(
    companyId,
    `
      SELECT service.id, categoria = 'cuenta_por_pagar' AS manual,
             'Servicio / gasto operativo' AS provider,
             concepto AS concept,
             GREATEST(monto-COALESCE(paid.amount,0),0)::text AS balance,
             monto::text AS total, COALESCE(paid.amount,0)::text AS paid,
             fecha::text AS date,
             'proyectado' AS status
      FROM costos_operativos service
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(movement.amount),0) AS amount FROM admin_treasury_movements movement
         WHERE movement.empresa_id=service.empresa_id
           AND movement.source_type=(CASE WHEN service.categoria='cuenta_por_pagar' THEN 'manual_payment' ELSE 'servicio_payment' END)
           AND split_part(movement.source_id,':',1)=service.id::text
      ) paid ON true
      WHERE service.empresa_id = $1
        AND (fecha >= $2::date OR ($3::boolean AND categoria='cuenta_por_pagar'))
        AND (NOT $3::boolean OR active)
        AND monto-COALESCE(paid.amount,0) > 0
        AND NOT ${salaryCostSql("'expense:' || service.id::text", hasLedger)}
        AND ${projectedOperatingCostSql("service")}
      ORDER BY fecha ASC, id ASC
    `,
    [companyId, today, dailyCosts !== undefined],
    { cache: includeSalaries },
  );

  const { cost_obligations_available, cost_reversals_available, instrument_links } = schedules.rows[0];
  let costs = dailyCosts ?? (cost_obligations_available && cost_reversals_available
    ? await withCompanyContext(companyId, (tx) => readCostObligations(tx, companyId, instrument_links, includeSalaries))
    : []);
  if (!includeContracts) costs = costs.filter(cost => !cost.costId.startsWith("contract:"));
  const filterRestrictedCosts = !includeSalaries && dailyCosts !== undefined;
  const filterLegacySalaryAliases = includeSalaries && dailyCosts === undefined && process.env.COST_OBLIGATIONS_ENABLED !== "true";
  if (costs.length && (filterRestrictedCosts || filterLegacySalaryAliases)) {
    const { rows } = await queryWithCompanyContext<{ cost_id: string }>(companyId,
      `SELECT cost_id FROM unnest($2::text[]) AS supplied(cost_id)
       WHERE ${filterLegacySalaryAliases ? "supplied.cost_id LIKE 'salary:%' OR " : ""}NOT ${salaryCostSql("supplied.cost_id", hasLedger)}`,
      [companyId, costs.map(({ costId }) => costId)], { cache: false });
    const visibleIds = new Set(rows.map(({ cost_id }) => cost_id));
    costs = costs.filter(({ costId }) => visibleIds.has(costId));
  }
  const expenseObligations = costs.filter((obligation) => !obligation.cancelled);
  const contractLinks = includeContracts && schedules.rows[0].contracts && costs.length
    ? (await queryWithCompanyContext<ContractLink>(companyId,
      `SELECT i.obligation_id AS "obligationId", i.contract_id AS "contractId", i.id AS "installmentId",
         i.installment_number AS "installmentNumber", c.counterparty, c.planned_account_id::text AS "plannedAccountId"
       FROM admin_contract_installments i
       JOIN admin_contracts c ON c.empresa_id=i.empresa_id AND c.id=i.contract_id
       WHERE i.empresa_id=$1 AND i.obligation_id=ANY($2::uuid[])`,
      [companyId, costs.map(o => o.id)], { cache: false })).rows
    : [];
  const contracts = new Map(contractLinks.map(link => [link.obligationId, link]));
  const versionedPayroll = includeSalaries
    ? await monthlyPayrollPayables(companyId, currentStart.slice(0, 7), expenseObligations)
    : null;
  const data: PayableSourceRow[] = [
    ...(dailyCosts ? costs : expenseObligations.filter(o => o.balanceCents > 0)).map(o => {
      const link = contracts.get(o.id);
      const totalCents = o.salarySensitive ? Math.max(o.sourceTotalCents ?? o.amountCents, o.amountCents) : o.amountCents;
      const paidCents = o.salarySensitive ? Math.max(0, totalCents - o.balanceCents) : o.paidCents;
      return {
        id: o.id, provider: link?.counterparty || o.concept, concept: link?.counterparty ? o.concept : `Costo de ${o.month}`,
        total: totalCents / 100, paid: paidCents / 100, balance: o.balanceCents / 100, date: o.dueDate,
        status: o.cancelled ? "cancelled" : o.instrumented ? "instrumented" : o.balanceCents === 0 ? "paid" : o.paidCents ? "partial" : "pendiente",
        costId: o.costId, currency: o.currency, scheduledAmount: 0, scheduledDate: null,
        source: link ? "contrato" : "costo_mensual", accountId: link?.plannedAccountId ?? undefined,
        contractId: link?.contractId, installmentId: link?.installmentId, installmentNumber: link?.installmentNumber,
      };
    }),
    ...issuedCheques.rows.map((row) => ({
      id: row.id,
      provider: dailyCosts ? row.beneficiary : row.provider,
      concept: row.concept,
      total: Number(row.balance),
      paid: row.cheque_status === "cleared" ? Number(row.balance) : 0,
      balance: ["issued", "accepted"].includes(row.cheque_status) ? Number(row.balance) : 0,
      date: row.date,
      status: dailyCosts ? row.cheque_status : row.status,
      accountId: row.account_id,
      currency: row.currency,
      sourceObligationId: row.source_id,
      scheduledAmount: 0,
      scheduledDate: null,
      source: "echeq",
    })),
    ...purchases.rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      concept: row.concept,
      total: Number(row.total),
      paid: Number(row.paid),
      balance: Number(row.balance),
      date: row.date,
      status: row.status,
      scheduledAmount: Math.min(Number(row.scheduled_amount), Number(row.balance)),
      scheduledDate: row.scheduled_date,
      source: "compra",
    })),
    ...(versionedPayroll ?? salaries.rows.map(row=>({id:row.id,employee:row.employee,total:Number(row.monthly)+Number(row.bonus)+Number(row.charges),paid:Number(row.paid)})))
      .map((row) => {
        const total = row.total;
        const paid = row.paid;
        return {
          id: row.id,
          provider: row.employee,
          concept: versionedPayroll ? "Sueldo base estimado · pendiente de confirmar" : "Sueldo vigente + aguinaldo proporcional + cargas",
          total,
          paid,
          balance: Math.max(0, total - paid),
          date: nextStart,
          status: "sueldo",
          scheduledAmount: 0,
          scheduledDate: null,
          source: "sueldo",
        };
      })
      .filter((row) => row.balance > 0 || dailyCosts !== undefined),
    ...taxes.rows.map((row) => ({
      id: row.id,
      provider: row.provider,
      concept: row.concept,
      total: Number(row.total),
      paid: Number(row.paid),
      balance: Number(row.balance),
      date: row.date,
      status: row.status,
      scheduledAmount: 0,
      scheduledDate: null,
      source: "impuesto",
      amountUnknown: row.balance == null,
    })),
    ...projectedServices.rows.filter(row=>!expenseObligations.some(o=>o.costId===`expense:${row.id}`&&o.month===String(row.date).slice(0,7))).map((row) => ({
      id: row.id,
      provider: row.provider,
      concept: row.concept,
      total: Number(row.total),
      paid: Number(row.paid),
      balance: Number(row.balance),
      date: row.date,
      status: row.status,
      scheduledAmount: 0,
      scheduledDate: null,
      source: dailyCosts && row.manual ? "manual" : "servicio",
    })),
  ].sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));

  const balanceByCurrency = new Map<string, number>([["ARS", 0]]);
  for (const item of data) {
    const currency = ["echeq", "costo_mensual", "contrato"].includes(item.source) ? item.currency : "ARS";
    if (!currency) continue;
    balanceByCurrency.set(currency, (balanceByCurrency.get(currency) ?? 0) + Math.round(item.balance * 100));
  }
  return {
    data,
    meta: {
      count: data.length,
      total: (balanceByCurrency.get("ARS") ?? 0) / 100,
      byCurrency: [...balanceByCurrency].sort(([left], [right]) => left.localeCompare(right))
        .map(([currency, cents]) => ({ currency, balance: cents / 100 })),
    },
  };
}

export { getCashflowSnapshot as getCashflow } from "@/lib/cashflow-read";
