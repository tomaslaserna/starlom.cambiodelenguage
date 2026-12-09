export type VendorScoreComponent = "acquisition" | "reactivation" | "development" | "collections";
export type VendorScoreStatus = "consolidated" | "provisional" | "insufficient";
export type ComponentResult = { measurable: boolean; score: number | null; evidenceCount: number; estimated?: boolean };

const WEIGHTS: Record<VendorScoreComponent, number> = {
  acquisition: 25, reactivation: 20, development: 30, collections: 25,
};

const round = (value: number, digits = 2) => Number(value.toFixed(digits));
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function classifyReactivationGap(days: number) {
  if (days > 90) return { units: 1, kind: "recovered" as const, commissionEligible: true };
  if (days === 90) return { units: 1, kind: "recovered" as const, commissionEligible: false };
  if (days >= 60) return { units: 0.5, kind: "score_only" as const, commissionEligible: false };
  return { units: 0, kind: "none" as const, commissionEligible: false };
}

export function calculateComponentTarget(values: number[]) {
  if (values.length < 6) return 2;
  const sorted = [...values].sort((a, b) => a - b);
  const p75 = sorted[Math.ceil(sorted.length * 0.75) - 1] ?? 0;
  return Math.max(2, Math.ceil(p75));
}

export function calculatePortfolioDevelopment(input: {
  comparableCoverage: number;
  clients: Array<{ baseline: number; current: number }>;
}): ComponentResult {
  const eligible = input.clients.filter((row) => row.baseline > 0);
  if (eligible.length < 3) return { measurable: false, score: null, evidenceCount: eligible.length };
  const rawWeights = eligible.map((row) => row.baseline / eligible.reduce((sum, item) => sum + item.baseline, 0));
  const cappedWeights = rawWeights.map((weight) => Math.min(weight, 0.2));
  const weightTotal = cappedWeights.reduce((sum, weight) => sum + weight, 0) || 1;
  const estimated = input.comparableCoverage < 0.7;
  const score = eligible.reduce((sum, row, index) => {
    const growth = clamp((row.current - row.baseline) / row.baseline, -0.5, 0.5);
    const clientScore = 50 + 100 * growth;
    return sum + (estimated ? clamp(clientScore, 25, 75) : clientScore) * (cappedWeights[index] / weightTotal);
  }, 0);
  return {
    measurable: true,
    score: round(score),
    evidenceCount: eligible.length,
    estimated,
  };
}

export function calculateCollectionScore(documents: Array<{ clientId: string; amount: number; delayDays: number }>): ComponentResult {
  const eligible = documents.filter((row) => row.amount > 0 && Number.isFinite(row.delayDays));
  if (eligible.length < 3 || new Set(eligible.map((row) => row.clientId)).size < 2) {
    return { measurable: false, score: null, evidenceCount: eligible.length };
  }
  const amount = eligible.reduce((sum, row) => sum + row.amount, 0);
  const delay = eligible.reduce((sum, row) => sum + row.amount * Math.max(0, row.delayDays), 0) / amount;
  return { measurable: true, score: round(100 * (1 - Math.min(delay, 30) / 30)), evidenceCount: eligible.length };
}

export function combineVendorScore(components: Record<VendorScoreComponent, number | null>) {
  const availableComponents = (Object.keys(WEIGHTS) as VendorScoreComponent[]).filter((key) => components[key] !== null);
  if (availableComponents.length < 2) return { score: null, status: "insufficient" as const, availableComponents };
  const totalWeight = availableComponents.reduce((sum, key) => sum + WEIGHTS[key], 0);
  const score = availableComponents.reduce((sum, key) => sum + (components[key] ?? 0) * WEIGHTS[key], 0) / totalWeight;
  return { score: Math.round(score), status: availableComponents.length === 4 ? "consolidated" as const : "provisional" as const, availableComponents };
}
