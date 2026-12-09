import { withCompanyContext } from "@/lib/db";
import { localDateIso } from "@/lib/timezone";
import {
  calculateCollectionScore,
  calculateComponentTarget,
  calculatePortfolioDevelopment,
  classifyReactivationGap,
  combineVendorScore,
} from "@/lib/vendor-score-domain";

type LifecycleRow = { sale_id: string; client_id: string; delivered_at: string; prior_at: string | null; purchase_number: string; event_units: string | null };
type DevelopmentRow = { client_id: string; baseline: string; current: string; baseline_coverage: string; current_coverage: string };
type CollectionRow = { client_id: string; amount: string; delay_days: string };

const dayDiff = (later: string, earlier: string) => Math.floor((Date.parse(later) - Date.parse(earlier)) / 86_400_000);
const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
};

export async function ensureVendorScoreSnapshot(companyId: number, sellerId: string, asOf = new Date()) {
  const end = localDateIso(asOf);
  const startDate = new Date(`${end}T12:00:00Z`); startDate.setUTCDate(startDate.getUTCDate() - 89);
  const priorDate = new Date(startDate); priorDate.setUTCDate(priorDate.getUTCDate() - 90);
  const start = localDateIso(startDate); const prior = localDateIso(priorDate);

  await withCompanyContext(companyId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`vendor-score:${companyId}:${sellerId}:${end}`]);
      const policyResult = await client.query<{ id: string }>(`SELECT id::text FROM vendor_score_policies WHERE empresa_id = $1 AND effective_from <= $2::date ORDER BY effective_from DESC LIMIT 1`, [companyId, end]);
      const policyId = policyResult.rows[0]?.id;
      if (!policyId) return;

      const lifecycle = await client.query<LifecycleRow>(`
        WITH adjustment AS (
          SELECT sale_id, COALESCE(SUM(CASE class_name WHEN 'ND' THEN amount ELSE -amount END),0) AS gross_delta
          FROM sales_internal_documents WHERE empresa_id=$1 GROUP BY sale_id
        ), delivered AS (
          SELECT s.id AS sale_id, s.client_id, COALESCE(s.sale_date::timestamptz, s.created_at) AS delivered_at,
                 LAG(COALESCE(s.sale_date::timestamptz, s.created_at)) OVER (PARTITION BY s.client_id ORDER BY COALESCE(s.sale_date::timestamptz, s.created_at), s.id) AS prior_at,
                 ROW_NUMBER() OVER (PARTITION BY s.client_id ORDER BY COALESCE(s.sale_date::timestamptz, s.created_at), s.id) AS purchase_number
            FROM sales s LEFT JOIN adjustment a ON a.sale_id=s.id
           WHERE s.empresa_id = $1 AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
             AND GREATEST(COALESCE(s.source_net_amount, s.total_amount / (1 + COALESCE(s.vat_rate,21)/100)) + COALESCE(a.gross_delta,0)/(1 + COALESCE(s.vat_rate,21)/100),0) > 0.005
        ) SELECT d.sale_id::text,d.client_id::text,d.delivered_at::text,d.prior_at::text,d.purchase_number::text,event.score_units::text AS event_units
            FROM delivered d JOIN clients c ON c.id=d.client_id AND c.empresa_id=$1
            LEFT JOIN vendor_portfolio_events event ON event.empresa_id=$1 AND event.evidence_sale_id=d.sale_id AND event.seller_id=$2::uuid AND event.event_type IN ('reactivation_score','reactivation_commission')
           WHERE d.delivered_at::date BETWEEN $3::date AND $4::date
             AND (event.id IS NOT NULL OR (c.origin_seller_id=$2::uuid AND c.origin_seller_assigned_at <= d.delivered_at))`, [companyId, sellerId, start, end]);

      const acquisitionUnits = lifecycle.rows.filter((row) => Number(row.purchase_number) === 1).length;
      const reactivationUnits = lifecycle.rows.reduce((sum, row) => row.event_units != null ? sum + Number(row.event_units) : row.prior_at ? sum + classifyReactivationGap(dayDiff(row.delivered_at, row.prior_at)).units : sum, 0);
      const observationResult = await client.query<{ units: string }>(`SELECT SUM(score_units)::text AS units FROM vendor_portfolio_events WHERE empresa_id=$1 AND occurred_at >= $2::date - INTERVAL '12 months' GROUP BY seller_id,date_trunc('quarter',occurred_at)`, [companyId,end]);
      const target = calculateComponentTarget(observationResult.rows.map((row) => Number(row.units)));
      const tenureResult = await client.query<{ days: string }>(`SELECT GREATEST($3::date-p.created_at::date,0)::text AS days FROM profiles p JOIN usuario_empresa ue ON ue.id_usuario=p.id AND ue.empresa_id=$1 AND ue.activo=TRUE WHERE p.id=$2::uuid`, [companyId,sellerId,end]);
      const tenureDays = Number(tenureResult.rows[0]?.days ?? 0);
      const acquisition = tenureDays >= 60 ? Math.min(100, 100 * acquisitionUnits / target) : null;
      const reactivation = tenureDays >= 90 ? Math.min(100, 100 * reactivationUnits / target) : null;

      const developmentRows = await client.query<DevelopmentRow>(`
        WITH adjustment AS (
          SELECT sale_id,COALESCE(SUM(CASE class_name WHEN 'ND' THEN amount ELSE -amount END),0) AS gross_delta FROM sales_internal_documents WHERE empresa_id=$1 GROUP BY sale_id
        ), item_data AS (
          SELECT s.client_id,si.product_id,si.quantity,si.total_amount,COALESCE(s.sale_date,s.created_at::date) AS sold_on
          FROM sales s JOIN sale_items si ON si.sale_id=s.id AND si.empresa_id=s.empresa_id
          JOIN clients c ON c.id=s.client_id AND c.empresa_id=s.empresa_id
          LEFT JOIN adjustment a ON a.sale_id=s.id
          WHERE s.empresa_id=$1 AND c.origin_seller_id=$2::uuid AND c.origin_seller_assigned_at < $4::date
            AND COALESCE(s.order_status::text,s.status::text,'')='entregado' AND COALESCE(s.sale_date,s.created_at::date) BETWEEN $3::date AND $5::date
            AND GREATEST(COALESCE(s.source_net_amount,s.total_amount/(1+COALESCE(s.vat_rate,21)/100))+COALESCE(a.gross_delta,0)/(1+COALESCE(s.vat_rate,21)/100),0)>0.005
            AND NOT EXISTS (SELECT 1 FROM vendor_portfolio_events event WHERE event.empresa_id=s.empresa_id AND event.client_id=s.client_id AND event.seller_id=$2::uuid AND event.occurred_at::date BETWEEN $4::date AND $5::date AND event.event_type IN ('acquisition','reactivation_score','reactivation_commission'))
        ), base_price AS (
          SELECT client_id,product_id,SUM(total_amount)/NULLIF(SUM(quantity),0) AS unit_price,SUM(total_amount) AS base_amount FROM item_data WHERE sold_on < $4::date GROUP BY client_id,product_id
        ), totals AS (
          SELECT client_id,SUM(total_amount) FILTER (WHERE sold_on < $4::date) AS baseline,SUM(total_amount) FILTER (WHERE sold_on >= $4::date) AS current_nominal FROM item_data GROUP BY client_id
        ), current_items AS (
          SELECT client_id,product_id,SUM(quantity) AS quantity,SUM(total_amount) AS total_amount FROM item_data WHERE sold_on >= $4::date GROUP BY client_id,product_id
        ), comparable AS (
          SELECT current.client_id,SUM(current.quantity*base.unit_price) AS current_adjusted,SUM(current.total_amount) AS current_comparable,SUM(base.base_amount) AS baseline_comparable
          FROM current_items current JOIN base_price base ON base.client_id=current.client_id AND base.product_id=current.product_id GROUP BY current.client_id
        ) SELECT totals.client_id::text,COALESCE(totals.baseline,0)::text AS baseline,COALESCE(comparable.current_adjusted,0)::text AS current,
                 (COALESCE(comparable.baseline_comparable,0)/NULLIF(totals.baseline,0))::text AS baseline_coverage,
                 (COALESCE(comparable.current_comparable,0)/NULLIF(totals.current_nominal,0))::text AS current_coverage
          FROM totals LEFT JOIN comparable USING(client_id)`, [companyId, sellerId, prior, start, end]);
      const comparableCoverage = developmentRows.rows.length ? Math.min(...developmentRows.rows.map((row) => Math.min(Number(row.baseline_coverage)||0, Number(row.current_coverage)||0))) : 0;
      const development = calculatePortfolioDevelopment({ comparableCoverage, clients: developmentRows.rows.map((row) => ({ baseline: Number(row.baseline), current: Number(row.current) })) });

      const collectionsRows = await client.query<CollectionRow>(`
        WITH due_sales AS (
          SELECT s.id,s.client_id,(s.sale_date::date+COALESCE(s.source_payment_term_days,c.payment_term_days,0)) AS due_date
          FROM sales s JOIN clients c ON c.id=s.client_id AND c.empresa_id=s.empresa_id
          WHERE s.empresa_id=$1 AND c.origin_seller_id=$2::uuid AND c.origin_seller_assigned_at <= s.sale_date::timestamptz
            AND COALESCE(s.order_status::text,s.status::text,'')='entregado'
        ), effective_paid AS (
          SELECT movement.sale_id,SUM(GREATEST(movement.credit-movement.debit,0)) AS paid_amount,
                 SUM(GREATEST(movement.credit-movement.debit,0)*GREATEST((COALESCE(echeq.settled_on,payment.payment_date)-due.due_date),0)) AS weighted_delay
          FROM current_account_movements movement JOIN payments payment ON payment.id=movement.payment_id AND payment.empresa_id=movement.empresa_id
          JOIN due_sales due ON due.id=movement.sale_id
          LEFT JOIN admin_echeqs echeq ON echeq.empresa_id=payment.empresa_id AND echeq.payment_id=payment.id AND echeq.status='cleared'
          WHERE movement.empresa_id=$1 AND payment.status::text='registrado' AND COALESCE(echeq.settled_on,payment.payment_date) BETWEEN $3::date AND $4::date
            AND (LOWER(payment.method) NOT IN ('echeck','echeq','cheque') OR echeq.id IS NOT NULL)
          GROUP BY movement.sale_id
        ), balances AS (
          SELECT sale_id,GREATEST(SUM(debit-credit),0) AS open_amount FROM current_account_movements WHERE empresa_id=$1 AND sale_id IS NOT NULL GROUP BY sale_id
        ) SELECT due.client_id::text,(COALESCE(paid.paid_amount,0)+CASE WHEN due.due_date <= $4::date THEN COALESCE(balance.open_amount,0) ELSE 0 END)::text AS amount,
                 ((COALESCE(paid.weighted_delay,0)+CASE WHEN due.due_date <= $4::date THEN COALESCE(balance.open_amount,0)*GREATEST($4::date-due.due_date,0) ELSE 0 END)/NULLIF(COALESCE(paid.paid_amount,0)+CASE WHEN due.due_date <= $4::date THEN COALESCE(balance.open_amount,0) ELSE 0 END,0))::text AS delay_days
          FROM due_sales due LEFT JOIN effective_paid paid ON paid.sale_id=due.id LEFT JOIN balances balance ON balance.sale_id=due.id
         WHERE COALESCE(paid.paid_amount,0)>0 OR (due.due_date <= $4::date AND COALESCE(balance.open_amount,0)>0)`, [companyId, sellerId, start, end]);
      const collections = calculateCollectionScore(collectionsRows.rows.map((row) => ({ clientId: row.client_id, amount: Number(row.amount), delayDays: Number(row.delay_days) })));
      const combined = combineVendorScore({ acquisition, reactivation, development: development.score, collections: collections.score });
      const evidence = { policyId, acquisitionUnits, reactivationUnits, lifecycleSales: lifecycle.rows.map((row) => row.sale_id), developmentClients: development.evidenceCount, comparableCoverage, collectionDocuments: collections.evidenceCount };
      const payload = { score: combined.score, status: combined.status, acquisition, reactivation, development: development.score, collections: collections.score, evidence };

      const existing = await client.query<{ id: string; payload: unknown }>(`SELECT id::text, jsonb_build_object('score', score, 'status', status, 'acquisition', acquisition_score, 'reactivation', reactivation_score, 'development', development_score, 'collections', collections_score, 'evidence', evidence) AS payload FROM vendor_score_snapshots WHERE empresa_id = $1 AND seller_id = $2::uuid AND period_end = $3::date AND superseded_at IS NULL`, [companyId, sellerId, end]);
      if (existing.rows[0] && stableJson(existing.rows[0].payload) === stableJson(payload)) return;
      const oldId = existing.rows[0]?.id;
      if (oldId) await client.query(`UPDATE vendor_score_snapshots SET superseded_at = now() WHERE id = $1::uuid AND empresa_id = $2`, [oldId, companyId]);
      const inserted = await client.query<{ id: string }>(`INSERT INTO vendor_score_snapshots (empresa_id,seller_id,policy_id,period_start,period_end,score,status,acquisition_score,reactivation_score,development_score,collections_score,comparable_coverage,development_estimated,evidence) VALUES ($1,$2::uuid,$3::uuid,$4::date,$5::date,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb) RETURNING id::text`, [companyId, sellerId, policyId, start, end, combined.score, combined.status, acquisition, reactivation, development.score, collections.score, comparableCoverage, development.estimated ?? false, JSON.stringify(evidence)]);
      const snapshotId = inserted.rows[0].id;
      if (oldId) await client.query(`UPDATE vendor_score_snapshots SET superseded_by = $1::uuid WHERE id = $2::uuid AND empresa_id = $3`, [snapshotId, oldId, companyId]);
      for (const [component, value] of Object.entries({ acquisition, reactivation, development: development.score, collections: collections.score })) {
        if (value !== null) await client.query(`INSERT INTO vendor_score_contributions (empresa_id,snapshot_id,component,contribution,evidence) VALUES ($1,$2::uuid,$3,$4,$5::jsonb)`, [companyId, snapshotId, component, value, JSON.stringify(evidence)]);
      }
  });
}
