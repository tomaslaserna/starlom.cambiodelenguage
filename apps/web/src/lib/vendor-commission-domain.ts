export type CommissionCycleType = "nuevo" | "recuperado" | "continuidad";

export type CommissionPolicy = {
  recoveryDays: number;
  newFirstRate: number;
  newSecondRate: number;
  newRecurringRate: number;
  recoveredFirstRate: number;
  recoveredSecondRate: number;
  recoveredRecurringRate: number;
};

export type CommissionSale = {
  saleId: string;
  clientId: string;
  sellerId: string;
  deliveredAt: string;
  saleNumber: string;
  netCurrent: number;
  profitCurrent: number;
  grossCurrent: number;
  initialCycleType?: "nuevo" | "recuperado";
  ownershipCycleStartedAt?: string;
};

export type ClassifiedCommissionSale = CommissionSale & {
  cycleType: CommissionCycleType;
  cyclePurchaseNumber: number;
  rate: number;
};

export type CommissionAmountInput = {
  profitCurrent: number;
  grossCurrent: number;
  grossCollected: number;
  rate: number;
};

export type CommissionAmounts = {
  total: number;
  available: number;
  pending: number;
  collectedRatio: number;
};

const DAY_MS = 86_400_000;

function money(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function saleOrder(left: CommissionSale, right: CommissionSale) {
  const time = Date.parse(left.deliveredAt) - Date.parse(right.deliveredAt);
  if (time !== 0) return time;
  const number = left.saleNumber.localeCompare(right.saleNumber, "es", { numeric: true, sensitivity: "base" });
  if (number !== 0) return number;
  return left.saleId.localeCompare(right.saleId);
}

function rateFor(policy: CommissionPolicy, cycleType: CommissionCycleType, purchaseNumber: number) {
  if (cycleType === "nuevo") {
    if (purchaseNumber === 1) return policy.newFirstRate;
    if (purchaseNumber === 2) return policy.newSecondRate;
    return policy.newRecurringRate;
  }
  if (cycleType === "recuperado") {
    if (purchaseNumber === 1) return policy.recoveredFirstRate;
    if (purchaseNumber === 2) return policy.recoveredSecondRate;
    return policy.recoveredRecurringRate;
  }
  return policy.newRecurringRate;
}

export function classifyCommissionSales(
  sales: CommissionSale[],
  policy: CommissionPolicy,
): ClassifiedCommissionSale[] {
  return classifyCommissionSalesWithPolicy(sales, () => policy);
}

export function classifyCommissionSalesWithPolicy(
  sales: CommissionSale[],
  policyForSale: (sale: CommissionSale) => CommissionPolicy,
): ClassifiedCommissionSale[] {
  const eligible = sales
    .filter((sale) => Number.isFinite(sale.netCurrent) && sale.netCurrent > 0.005)
    .sort(saleOrder);
  const byClient = new Map<string, CommissionSale[]>();
  for (const sale of eligible) {
    const ownershipKey = `${sale.clientId}:${sale.sellerId}:${sale.ownershipCycleStartedAt ?? "initial"}`;
    const clientSales = byClient.get(ownershipKey) ?? [];
    clientSales.push(sale);
    byClient.set(ownershipKey, clientSales);
  }

  const classified: ClassifiedCommissionSale[] = [];
  for (const clientSales of byClient.values()) {
    let previous: CommissionSale | null = null;
    let cycle: "nuevo" | "recuperado" = "nuevo";
    let purchaseNumber = 0;
    for (const sale of clientSales) {
      const policy = policyForSale(sale);
      if (!previous) {
        cycle = sale.initialCycleType ?? "nuevo";
        purchaseNumber = 1;
      } else {
        const gapDays = (Date.parse(sale.deliveredAt) - Date.parse(previous.deliveredAt)) / DAY_MS;
        if (gapDays > policy.recoveryDays) {
          cycle = "recuperado";
          purchaseNumber = 1;
        } else {
          purchaseNumber += 1;
        }
      }
      const cycleType: CommissionCycleType = purchaseNumber <= 2 ? cycle : "continuidad";
      classified.push({
        ...sale,
        cycleType,
        cyclePurchaseNumber: purchaseNumber,
        rate: rateFor(policy, cycleType, purchaseNumber),
      });
      previous = sale;
    }
  }
  return classified.sort(saleOrder);
}

export function calculateCommissionAmounts(input: CommissionAmountInput): CommissionAmounts {
  const profitCurrent = Math.max(0, Number.isFinite(input.profitCurrent) ? input.profitCurrent : 0);
  const grossCurrent = Math.max(0, Number.isFinite(input.grossCurrent) ? input.grossCurrent : 0);
  const grossCollected = Math.max(0, Number.isFinite(input.grossCollected) ? input.grossCollected : 0);
  const rate = Math.max(0, Number.isFinite(input.rate) ? input.rate : 0);
  const total = money(profitCurrent * rate / 100);
  const collectedRatio = grossCurrent > 0 ? Math.min(grossCollected / grossCurrent, 1) : 0;
  const available = money(total * collectedRatio);
  return { total, available, pending: money(total - available), collectedRatio };
}
