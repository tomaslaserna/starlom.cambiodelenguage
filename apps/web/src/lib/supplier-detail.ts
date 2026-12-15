import { getSupplier, type Supplier } from "@/lib/catalog-management";
import { queryWithCompanyContext, withCompanyReadSnapshot } from "@/lib/db";

export type SupplierSummary = {
  totalPurchased: number;
  receivedPurchaseCount: number;
  lastPurchaseDate: string | null;
  outstandingBalance: number;
  paymentTermDays: number;
  activeProductCount: number;
};

export type SupplierProduct = {
  id: string;
  sku: string;
  name: string;
  category: string;
  cost: number;
  presentationUnits: number;
};

export type SupplierPurchase = {
  id: string;
  purchaseNumber: string;
  date: string | null;
  description: string;
  total: number;
  paid: number;
  balance: number;
  dueDate: string | null;
  status: string;
  taxMode: string;
  vatRate: number;
  packageStatus: string;
};

type SupplierDirectPayment = {
  id: string;
  purchaseId: string;
  date: string;
  amount: number;
  method: string;
  reference: string;
};

type SupplierEcheq = {
  id: string;
  number: string;
  beneficiary: string;
  accountId: string;
  accountName: string;
  dueDate: string;
  clearedOn: string | null;
  amount: number;
  currency: "ARS";
  status: "issued" | "accepted" | "cleared" | "cancelled" | "returned";
  allocations: { purchaseId: string; amount: number }[];
};

export type SupplierDetail360 = {
  echeqsAvailable: boolean;
  supplier: Supplier;
  summary: SupplierSummary;
  products: SupplierProduct[];
  purchases: SupplierPurchase[];
  openPurchases: SupplierPurchase[];
  directPayments: SupplierDirectPayment[];
  appliedEcheqs: SupplierEcheq[];
  pendingDebitEcheqs: SupplierEcheq[];
  reversedEcheqs: SupplierEcheq[];
};

type SummaryRow = {
  has_allocations: boolean;
  total_purchased: string | null;
  received_purchase_count: string | null;
  last_purchase_date: string | null;
  outstanding_balance: string | null;
  active_product_count: string | null;
};

type ProductRow = {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  cost: string | null;
  presentation_units: number | null;
};

type PurchaseRow = {
  id: string;
  purchase_number: string | null;
  purchase_date: string | null;
  description: string | null;
  total_amount: string | null;
  paid_amount: string | null;
  balance: string | null;
  due_date: string | null;
  status: string | null;
  tax_mode: string | null;
  vat_rate: string | null;
  package_status: string | null;
};

export async function getSupplierDetail360(
  companyId: number,
  supplierId: string,
): Promise<SupplierDetail360> {
  return withCompanyReadSnapshot(companyId, () => readSupplierDetail(companyId, supplierId));
}

async function readSupplierDetail(companyId: number, supplierId: string): Promise<SupplierDetail360> {
  const supplier = await getSupplier(companyId, supplierId);

  const summaryResult = await queryWithCompanyContext<SummaryRow>(
    companyId,
    `
      SELECT
        to_regclass('public.admin_outgoing_echeq_allocations') IS NOT NULL
          AND (SELECT count(*)=3 FROM information_schema.columns WHERE table_schema='public'
            AND table_name='admin_outgoing_echeqs' AND column_name IN ('source_type','source_id','currency')) AS has_allocations,
        COALESCE(SUM(total_amount) FILTER (WHERE status = 'recibida'), 0)::text AS total_purchased,
        COUNT(*) FILTER (WHERE status = 'recibida')::text AS received_purchase_count,
        MAX(purchase_date) FILTER (WHERE status = 'recibida')::text AS last_purchase_date,
        COALESCE(
          SUM(GREATEST(total_amount - paid_amount, 0)) FILTER (WHERE status = 'recibida'),
          0
        )::text AS outstanding_balance,
        (
          SELECT COUNT(*)::text
          FROM products
          WHERE empresa_id = $1 AND supplier_id = $2::uuid AND active = true
        ) AS active_product_count
      FROM purchases
      WHERE empresa_id = $1 AND supplier_id = $2::uuid
    `,
    [companyId, supplierId],
  );
  const productsResult = await queryWithCompanyContext<ProductRow>(
    companyId,
    `
      SELECT id::text AS id, sku, name, category, cost::text, presentation_units
      FROM products
      WHERE empresa_id = $1 AND supplier_id = $2::uuid AND active = true
      ORDER BY name ASC, id ASC
    `,
    [companyId, supplierId],
  );
  const purchasesResult = await queryWithCompanyContext<PurchaseRow>(
    companyId,
    `
      SELECT id::text AS id, 'OC-' || upper(left(id::text, 8)) AS purchase_number,
             purchase_date::text, description,
             total_amount::text, paid_amount::text,
             floor(GREATEST(total_amount - COALESCE(paid_amount,0), 0)*100)/100 AS balance,
             due_date::text, status, tax_mode, vat_rate::text, package_status
      FROM purchases
      WHERE empresa_id = $1 AND supplier_id = $2::uuid
      ORDER BY COALESCE(purchase_date, created_at::date) DESC, created_at DESC, id DESC
    `,
    [companyId, supplierId],
  );
  const { rows: directPayments } = await queryWithCompanyContext<SupplierDirectPayment>(
    companyId,
    `SELECT pay.id::text, pay.purchase_id AS "purchaseId", pay.payment_date::text AS date,
            pay.amount::float8 AS amount, pay.method, COALESCE(pay.reference,'') AS reference
       FROM payments pay
       JOIN purchases p ON p.empresa_id=pay.empresa_id AND p.id=pay.purchase_id
      WHERE pay.empresa_id=$1 AND p.supplier_id=$2::uuid
        AND pay.entity_type='pago' AND pay.status='registrado'
      ORDER BY pay.payment_date DESC, pay.id`,
    [companyId, supplierId],
  );
  const summary = summaryResult.rows[0];
  const { rows: echeqs } = summary?.has_allocations ? await queryWithCompanyContext<SupplierEcheq>(
    companyId,
    `SELECT e.id::text, e.cheque_number AS number, e.beneficiary,
            e.account_id::text AS "accountId", bank.name AS "accountName",
            e.due_date::text AS "dueDate", e.cleared_on::text AS "clearedOn",
            e.amount::float8 AS amount, e.currency, e.status,
            jsonb_agg(jsonb_build_object('purchaseId', a.purchase_id, 'amount', a.amount_cents::numeric/100)
              ORDER BY a.purchase_id) AS allocations
       FROM admin_outgoing_echeqs e
       JOIN admin_outgoing_echeq_allocations a
         ON a.empresa_id=e.empresa_id AND a.echeq_id=e.id AND a.supplier_id=e.source_id
       JOIN admin_treasury_accounts bank ON bank.empresa_id=e.empresa_id AND bank.id=e.account_id
      WHERE e.empresa_id=$1 AND e.source_type='supplier' AND e.source_id=$2::uuid
      GROUP BY e.id, bank.name
      ORDER BY e.due_date DESC, e.id DESC`,
    [companyId, supplierId],
  ) : { rows: [] };
  const purchases = purchasesResult.rows.map((row) => ({
    id: row.id,
    purchaseNumber: row.purchase_number ?? "",
    date: row.purchase_date,
    description: row.description ?? "",
    total: Number(row.total_amount ?? 0),
    paid: Number(row.paid_amount ?? 0),
    balance: Math.max(0, Number(row.balance ?? 0)),
    dueDate: row.due_date,
    status: row.status ?? "",
    taxMode: row.tax_mode ?? "",
    vatRate: Number(row.vat_rate ?? 0),
    packageStatus: row.package_status ?? "",
  }));
  return {
    supplier,
    echeqsAvailable: Boolean(summary?.has_allocations),
    directPayments,
    appliedEcheqs: echeqs.filter(e => ["issued", "accepted", "cleared"].includes(e.status)),
    pendingDebitEcheqs: echeqs.filter(e => e.status === "issued" || e.status === "accepted"),
    reversedEcheqs: echeqs.filter(e => e.status === "cancelled" || e.status === "returned"),
    summary: {
      totalPurchased: Number(summary?.total_purchased ?? 0),
      receivedPurchaseCount: Number(summary?.received_purchase_count ?? 0),
      lastPurchaseDate: summary?.last_purchase_date ?? null,
      outstandingBalance: Number(summary?.outstanding_balance ?? 0),
      paymentTermDays: supplier.paymentTermDays,
      activeProductCount: Number(summary?.active_product_count ?? productsResult.rows.length),
    },
    products: productsResult.rows.map((row) => ({
      id: row.id,
      sku: row.sku ?? "",
      name: row.name,
      category: row.category ?? "",
      cost: Number(row.cost ?? 0),
      presentationUnits: Number(row.presentation_units ?? 1),
    })),
    purchases,
    openPurchases: purchases.filter(p => p.status === "recibida" && p.balance > 0),
  };
}
