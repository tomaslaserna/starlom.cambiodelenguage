// Matemática pura del ritmo de compra por cliente. SIN imports "@/" ni DB.
// median y customerMetrics están movidos textualmente desde messages.ts.

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

export function customerMetrics(timestamps: number[]): { average: number; deviation: number; intervals: number } {
  const gaps: number[] = [];
  for (let index = 1; index < timestamps.length; index++) {
    gaps.push(Math.round((timestamps[index] - timestamps[index - 1]) / 86_400_000));
  }
  if (!gaps.length) return { average: 1, deviation: 0, intervals: 0 };

  const med = Math.max(1, median(gaps));
  const processed = gaps.map((gap) =>
    gaps.length >= 3 ? Math.max(med * 0.3, Math.min(med * 3, gap)) : gap,
  );
  let numerator = 0;
  let denominator = 0;
  for (const [index, gap] of processed.entries()) {
    const weight = index + 1;
    numerator += weight * gap;
    denominator += weight;
  }
  const average = Math.max(1, Math.round(numerator / denominator));
  const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  const variance = gaps.reduce((sum, gap) => sum + (gap - mean) ** 2, 0) / gaps.length;
  return { average, deviation: Math.round(Math.sqrt(variance)), intervals: gaps.length };
}

export const CUSTOMER_COMMERCIAL_STATES = ["al_dia", "contactar", "riesgo", "perdido", "sin_historial"] as const;
export type CustomerCommercialState = (typeof CUSTOMER_COMMERCIAL_STATES)[number];
export const CUSTOMER_COMMERCIAL_LABELS: Record<CustomerCommercialState, string> = {
  al_dia: "Al día", contactar: "Contactar", riesgo: "En riesgo", perdido: "Perdido", sin_historial: "Sin ritmo suficiente",
};

export type CustomerCommercialActivity = {
  state: CustomerCommercialState;
  purchases: number;
  intervals: number;
  lastPurchase: string | null;
  averageDays: number | null;
  deviationDays: number | null;
  daysSinceLastPurchase: number | null;
  delayDays: number | null;
  expectedNextPurchase: string | null;
  ratio: number | null;
  reason: string;
};

function calendarDay(iso: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const time = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? time : null;
}

// Enablement is independent. Directory rows, counters and follow-up share this rhythm.
export function classifyCustomerActivity(dates: readonly string[], asOfDate: string): CustomerCommercialActivity {
  const today = calendarDay(asOfDate);
  if (today === null) throw new RangeError("Fecha de clasificación inválida");
  const timestamps = [...new Set(dates.flatMap(date => {
    const time = calendarDay(date.slice(0, 10));
    return time !== null && time <= today ? [time] : [];
  }))].sort((a, b) => a - b);
  const purchases = timestamps.length;
  const last = purchases ? timestamps[purchases - 1] : null;
  const daysSince = last === null ? null : Math.floor((today - last) / 86_400_000);
  const base = {
    purchases, intervals: Math.max(0, purchases - 1),
    lastPurchase: last === null ? null : new Date(last).toISOString().slice(0, 10),
    daysSinceLastPurchase: daysSince,
  };
  if (purchases < 2) return {
    ...base, state: "sin_historial", averageDays: null, deviationDays: null,
    delayDays: null, expectedNextPurchase: null, ratio: null,
    reason: purchases === 0 ? "Sin compras entregadas" : "Hace falta otra fecha de compra para calcular el ritmo",
  };
  const metrics = customerMetrics(timestamps);
  const ratio = daysSince! / metrics.average;
  const state = ratio < 0.85 ? "al_dia" : ratio <= 1.25 ? "contactar" : ratio <= 2 ? "riesgo" : "perdido";
  return {
    ...base, state, averageDays: metrics.average, deviationDays: metrics.deviation,
    delayDays: daysSince! - metrics.average,
    expectedNextPurchase: new Date(last! + metrics.average * 86_400_000).toISOString().slice(0, 10),
    ratio, reason: "",
  };
}

// Alta = primera compra dentro de [start, next). Baja = con >=2 compras, la fecha
// (última + 2×average días) cae en [start, next). Devuelve las fechas en ms.
export function classifyChurn(
  timestamps: number[],
  periodStartMs: number,
  periodNextMs: number,
): { alta: boolean; baja: boolean; firstMs: number | null; lostMs: number | null } {
  const sorted = [...new Set(timestamps)].sort((a, b) => a - b);
  const purchases = sorted.length;
  if (purchases === 0) return { alta: false, baja: false, firstMs: null, lostMs: null };

  const firstMs = sorted[0];
  const lastMs = sorted[purchases - 1];
  const alta = firstMs >= periodStartMs && firstMs < periodNextMs;

  let baja = false;
  let lostMs: number | null = null;
  if (purchases >= 2) {
    const { average } = customerMetrics(sorted);
    lostMs = lastMs + 2 * average * 86_400_000;
    baja = lostMs >= periodStartMs && lostMs < periodNextMs;
  }
  return { alta, baja, firstMs, lostMs };
}
