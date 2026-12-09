import { withCompanyContext } from "@/lib/db";
import {
  calculateCollectionScore,
  calculateComponentTarget,
  calculatePortfolioDevelopment,
  classifyReactivationGap,
  combineVendorScore,
} from "@/lib/vendor-score-domain";

type LifecycleRow = { client_id: string; delivered_at: string; prior_at: string | null; purchase_number: string };
type DevelopmentRow = { client_id: string; baseline: string; current: string };
type CollectionRow = { client_id: string; amount: string; delay_days: string };

const dayDiff = (later: string, earlier: string) => Math.floor((Date.parse(later) - Date.parse(earlier)) / 86_400_000);
const isoDate = (value: Date) => value.toISOString().slice(0, 10);
const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
};

export async function ensureVendorScoreSnapshot(companyId: number, sellerId: string, asOf = new Date()) {
  const end = isoDate(asOf);
  const startDate = new Date(`${end}T00:00:00Z`); startDate.setUTCDate(startDate.getUTCDate() - 89);
  const priorDate = new Date(startDate); priorDate.setUTCDate(priorDate.getUTCDate() - 90);
  const start = isoDate(startDate); const prior = isoDate(priorDate);

  await withCompanyContext(companyId, async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`vendor-score:${companyId}:${sellerId}:${end}`]);
      const policyResult = await client.query<{ id: string }>(`SELECT id::text FROM vendor_score_policies WHERE empresa_id = $1 AND effective_from <= $3::date ORDER BY effective_from DESC LIMIT 1`, [companyId, sellerId, end]);
      const policyId = policyResult.rows[0]?.id;
      if (!policyId) return;

      const lifecycle = await client.query<LifecycleRow>(`
        WITH delivered AS (
          SELECT s.client_id, COALESCE(s.sale_date::timestamptz, s.created_at) AS delivered_at,
                 LAG(COALESCE(s.sale_date::timestamptz, s.created_at)) OVER (PARTITION BY s.client_id ORDER BY COALESCE(s.sale_date::timestamptz, s.created_at), s.id) AS prior_at,
                 ROW_NUMBER() OVER (PARTITION BY s.client_id ORDER BY COALESCE(s.sale_date::timestamptz, s.created_at), s.id) AS purchase_number
            FROM sales s JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
           WHERE s.empresa_id = $1 AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
             AND (c.origin_seller_id = $2::uuid OR c.assigned_seller_id = $2::uuid)
        ) SELECT client_id::text, delivered_at::text, prior_at::text, purchase_number::text
            FROM delivered WHERE delivered_at::date BETWEEN $3::date AND $4::date`, [companyId, sellerId, start, end]);

      const acquisitionUnits = lifecycle.rows.filter((row) => Number(row.purchase_number) === 1).length;
      const reactivationUnits = lifecycle.rows.reduce((sum, row) => row.prior_at ? sum + classifyReactivationGap(dayDiff(row.delivered_at, row.prior_at)).units : sum, 0);
      const target = calculateComponentTarget([]);
      const acquisition = Math.min(100, 100 * acquisitionUnits / target);
      const reactivation = Math.min(100, 100 * reactivationUnits / target);

      const developmentRows = await client.query<DevelopmentRow>(`
        SELECT s.client_id::text,
               COALESCE(SUM(CASE WHEN COALESCE(s.sale_date, s.created_at::date) >= $3::date AND COALESCE(s.sale_date, s.created_at::date) < $4::date THEN COALESCE(s.source_net_amount, s.total_amount / 1.21) ELSE 0 END),0)::text AS baseline,
               COALESCE(SUM(CASE WHEN COALESCE(s.sale_date, s.created_at::date) BETWEEN $4::date AND $5::date THEN COALESCE(s.source_net_amount, s.total_amount / 1.21) ELSE 0 END),0)::text AS current
          FROM sales s JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
         WHERE s.empresa_id = $1 AND COALESCE(s.order_status::text, s.status::text, '') = 'entregado'
           AND (c.origin_seller_id = $2::uuid OR c.assigned_seller_id = $2::uuid)
           AND COALESCE(s.sale_date, s.created_at::date) BETWEEN $3::date AND $5::date
           AND NOT EXISTS (SELECT 1 FROM vendor_portfolio_events event WHERE event.empresa_id = s.empresa_id AND event.client_id = s.client_id AND event.seller_id = $2::uuid AND event.occurred_at::date BETWEEN $4::date AND $5::date AND event.event_type IN ('acquisition','reactivation_score','reactivation_commission'))
         GROUP BY s.client_id`, [companyId, sellerId, prior, start, end]);
      const development = calculatePortfolioDevelopment({ comparableCoverage: 0, clients: developmentRows.rows.map((row) => ({ baseline: Number(row.baseline), current: Number(row.current) })) });

      const collectionsRows = await client.query<CollectionRow>(`
        SELECT s.client_id::text, movement.credit::text AS amount,
               GREATEST((payment.payment_date - (s.sale_date::date + COALESCE(s.source_payment_term_days, c.payment_term_days, 0))), 0)::text AS delay_days
          FROM current_account_movements movement
          JOIN payments payment ON payment.id = movement.payment_id AND payment.empresa_id = movement.empresa_id
          JOIN sales s ON s.id = movement.sale_id AND s.empresa_id = movement.empresa_id
          JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
         WHERE movement.empresa_id = $1 AND (c.origin_seller_id = $2::uuid OR c.assigned_seller_id = $2::uuid)
           AND payment.status::text = 'registrado' AND payment.payment_date BETWEEN $3::date AND $4::date
           AND movement.credit > 0
           AND (LOWER(payment.method) NOT IN ('echeck','echeq','cheque') OR EXISTS (
             SELECT 1 FROM admin_echeqs echeq WHERE echeq.empresa_id = payment.empresa_id AND echeq.payment_id = payment.id AND echeq.status = 'cleared'))`, [companyId, sellerId, start, end]);
      const collections = calculateCollectionScore(collectionsRows.rows.map((row) => ({ clientId: row.client_id, amount: Number(row.amount), delayDays: Number(row.delay_days) })));
      const combined = combineVendorScore({ acquisition, reactivation, development: development.score, collections: collections.score });
      const evidence = { acquisitionUnits, reactivationUnits, developmentClients: development.evidenceCount, collectionDocuments: collections.evidenceCount };
      const payload = { score: combined.score, status: combined.status, acquisition, reactivation, development: development.score, collections: collections.score, evidence };

      const existing = await client.query<{ id: string; payload: unknown }>(`SELECT id::text, jsonb_build_object('score', score, 'status', status, 'acquisition', acquisition_score, 'reactivation', reactivation_score, 'development', development_score, 'collections', collections_score, 'evidence', evidence) AS payload FROM vendor_score_snapshots WHERE empresa_id = $1 AND seller_id = $2::uuid AND period_end = $3::date AND superseded_at IS NULL`, [companyId, sellerId, end]);
      if (existing.rows[0] && stableJson(existing.rows[0].payload) === stableJson(payload)) return;
      const oldId = existing.rows[0]?.id;
      if (oldId) await client.query(`UPDATE vendor_score_snapshots SET superseded_at = now() WHERE id = $1::uuid AND empresa_id = $2`, [oldId, companyId]);
      const inserted = await client.query<{ id: string }>(`INSERT INTO vendor_score_snapshots (empresa_id,seller_id,policy_id,period_start,period_end,score,status,acquisition_score,reactivation_score,development_score,collections_score,comparable_coverage,development_estimated,evidence) VALUES ($1,$2::uuid,$3::uuid,$4::date,$5::date,$6,$7,$8,$9,$10,$11,0,$12,$13::jsonb) RETURNING id::text`, [companyId, sellerId, policyId, start, end, combined.score, combined.status, acquisition, reactivation, development.score, collections.score, development.estimated ?? false, JSON.stringify(evidence)]);
      const snapshotId = inserted.rows[0].id;
      if (oldId) await client.query(`UPDATE vendor_score_snapshots SET superseded_by = $1::uuid WHERE id = $2::uuid AND empresa_id = $3`, [snapshotId, oldId, companyId]);
      for (const [component, value] of Object.entries({ acquisition, reactivation, development: development.score, collections: collections.score })) {
        if (value !== null) await client.query(`INSERT INTO vendor_score_contributions (empresa_id,snapshot_id,component,contribution,evidence) VALUES ($1,$2::uuid,$3,$4,'{}'::jsonb)`, [companyId, snapshotId, component, value]);
      }
  });
}
