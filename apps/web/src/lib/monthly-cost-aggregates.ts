import { ApiError } from "@/lib/api-response";
import { queryWithCompanyContext } from "@/lib/db";
import { shiftMonthKey } from "./month-range";
import { contractCostCents } from "./monthly-cost-ledger";

type CostAggregate = {
  company_id: string;
  months: number;
  salaries: string;
  expenses: string;
  pending: number;
  original_salaries: string;
  original_expenses: string;
};

// Project only period-level figures. The ledger contains staff names, salary versions,
// and individual source amounts that the result and closure screens do not need.
async function readCostAggregate(companyId: number, firstMonth: string, endMonth: string) {
  const table = await queryWithCompanyContext<{ available: boolean }>(companyId,
    "SELECT to_regclass('public.admin_monthly_cost_ledger') IS NOT NULL AS available", [], { cache: false });
  if (!table.rows[0]?.available) return null;

  const { rows } = await queryWithCompanyContext<CostAggregate>(companyId, `
    WITH ledger AS (
      SELECT state, source_snapshot, state->>'baselineMonth' AS baseline, state->>'companyId' AS company_id
      FROM admin_monthly_cost_ledger WHERE empresa_id = $1
    ), months AS (
      SELECT ledger.*, month_date::date, to_char(month_date, 'YYYY-MM') AS month
      FROM ledger CROSS JOIN LATERAL generate_series(
        GREATEST(($2 || '-01')::date, (baseline || '-01')::date),
        ($3 || '-01')::date - INTERVAL '1 month', INTERVAL '1 month'
      ) AS month_date
      WHERE company_id = $1::text
    ), current_costs AS (
      SELECT item->>'source' AS kind, (item->>'totalCents')::numeric AS cents, 0 AS pending
      FROM months m CROSS JOIN LATERAL jsonb_array_elements(m.state->'snapshots'->m.month->'rows') AS item
      UNION ALL
      SELECT cost->>'source',
        CASE WHEN (version->>'active')::boolean AND
          (cost->>'source' = 'salary' OR cost->>'durationMonths' IS NOT NULL OR decision IS TRUE) THEN
          (version->>'amountCents')::numeric + CASE WHEN cost->>'source' = 'salary' THEN
            CASE WHEN (version->>'bonus')::boolean THEN ROUND((version->>'amountCents')::numeric / 12) ELSE 0 END
            + ROUND((version->>'amountCents')::numeric * (version->>'chargesPercent')::numeric / 100)
          ELSE 0 END
        ELSE 0 END,
        CASE WHEN (version->>'active')::boolean AND cost->>'source' = 'expense'
            AND cost->>'durationMonths' IS NULL AND decision IS NULL THEN 1 ELSE 0 END
      FROM months m CROSS JOIN LATERAL jsonb_array_elements(m.state->'costs') AS cost
      CROSS JOIN LATERAL (
        SELECT item AS version FROM jsonb_array_elements(cost->'versions') AS item
        WHERE item->>'from' <= m.month ORDER BY item->>'from' DESC LIMIT 1
      ) versioned
      CROSS JOIN LATERAL (SELECT CASE WHEN cost->>'source' = 'expense' AND cost->>'durationMonths' IS NULL
        THEN (m.state->'decisions'->m.month->>(cost->>'id'))::boolean END AS decision) chosen
      WHERE NOT (m.state->'snapshots' ? m.month)
        AND (cost->>'durationMonths' IS NULL OR m.month_date < ((cost->>'start') || '-01')::date +
          make_interval(months => (cost->>'durationMonths')::integer))
    ), original_expenses AS (
      SELECT SUM((expense->>'amount')::numeric) AS total
      FROM months m CROSS JOIN LATERAL jsonb_array_elements(m.source_snapshot->'expenses') AS expense
      WHERE (expense->>'active')::boolean AND expense->>'start' <= m.month
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m.state->'excluded') AS excluded
          WHERE excluded->>'costId' = 'expense:' || (expense->>'id'))
        AND CASE WHEN expense->>'durationMonths' IS NOT NULL THEN
          m.month_date < ((expense->>'start') || '-01')::date + make_interval(months => (expense->>'durationMonths')::integer)
        ELSE COALESCE((SELECT (entry->>'included')::boolean
          FROM jsonb_array_elements(m.source_snapshot->'decisions') WITH ORDINALITY AS entries(entry, ord)
          WHERE entry->>'costId' = expense->>'id' AND entry->>'month' = m.month
          ORDER BY ord DESC LIMIT 1), expense->>'start' = m.baseline AND m.month = m.baseline) END
    )
    SELECT ledger.company_id, (SELECT COUNT(*)::integer FROM months) AS months,
      COALESCE((SELECT SUM(cents) / 100 FROM current_costs WHERE kind = 'salary'), 0)::text AS salaries,
      COALESCE((SELECT SUM(cents) / 100 FROM current_costs WHERE kind = 'expense'), 0)::text AS expenses,
      COALESCE((SELECT SUM(pending) FROM current_costs), 0)::integer AS pending,
      COALESCE((SELECT SUM((salary->>'monthly')::numeric * (1 +
          CASE WHEN (salary->>'bonus')::boolean THEN 1::numeric / 12 ELSE 0 END + (salary->>'chargesPercent')::numeric / 100))
        FROM months m CROSS JOIN LATERAL jsonb_array_elements(m.source_snapshot->'salaries') AS salary
        WHERE (salary->>'active')::boolean), 0)::text AS original_salaries,
      COALESCE((SELECT total FROM original_expenses), 0)::text AS original_expenses
    FROM ledger`, [companyId, firstMonth, endMonth], { cache: false });
  const aggregate = rows[0];
  if (aggregate && aggregate.company_id !== String(companyId)) throw new ApiError(409, "La configuración no pertenece a esta empresa");
  return aggregate ?? null;
}

export async function readMonthlyCostStatus(companyId: number, month: string) {
  const aggregate = await readCostAggregate(companyId, month, shiftMonthKey(month, 1));
  if (!aggregate?.months) return { initialized: Boolean(aggregate), totals: null };
  const salaries = Number(aggregate.salaries);
  const expenses = (Math.round(Number(aggregate.expenses) * 100) + await contractCostCents(companyId, month)) / 100;
  return { initialized: true, totals: { total: salaries + expenses, salaries, expenses, pending: aggregate.pending } };
}

export async function readMonthlyCostAdjustment(companyId: number, from: string, toExclusive: string) {
  const aggregate = await readCostAggregate(companyId, from.slice(0, 7), toExclusive.slice(0, 7));
  const salaries = aggregate ? Number(aggregate.salaries) - Number(aggregate.original_salaries) : 0;
  const contracts = await contractCostCents(companyId, from.slice(0, 7), toExclusive.slice(0, 7));
  const expenses = (aggregate ? Number(aggregate.expenses) - Number(aggregate.original_expenses) : 0) + contracts / 100;
  return { total: salaries + expenses, salaries, expenses };
}
