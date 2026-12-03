export type DemandEvent = { saleId: string; date: string; quantity: number; clientId?: string };
export type DemandClass = "habitual" | "ciclo_largo" | "ocasional" | "sin_demanda";
export type DemandInput = {
  asOf: string; events: DemandEvent[]; physical: number; reserved: number; incoming: number;
  minimum: number; pack: number; leadDays: number; returnedQuantity?: number; stockoutDays?: number;
};
const DAY = 86_400_000;
const median = (values: number[]) => {
  const a = [...values].sort((x, y) => x - y), mid = Math.floor(a.length / 2);
  return a.length ? a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2 : 0;
};
const clean = (n: number) => Math.round(n * 1e6) / 1e6;

/** Forecast cutoff is exclusive: only completed days enter a prediction/backtest. */
export function planDemand(input: DemandInput) {
  const cutoff = Date.parse(`${input.asOf.slice(0, 10)}T00:00:00Z`);
  const orders = new Map<string, { date: number; quantity: number; clientId?: string }>();
  for (const e of input.events) {
    const date = Date.parse(`${e.date.slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(date) || date >= cutoff || date < cutoff - 180 * DAY || !Number.isFinite(e.quantity) || e.quantity <= 0) continue;
    const previous = orders.get(e.saleId);
    orders.set(e.saleId, { date: previous?.date ?? date, quantity: (previous?.quantity ?? 0) + e.quantity, clientId: e.clientId });
  }
  const all = [...orders.values()].sort((a, b) => a.date - b.date);
  const recent = all.filter(e => e.date >= cutoff - 90 * DAY);
  const weeks = new Set(recent.map(e => Math.floor((e.date / DAY + 3) / 7))).size;
  const gaps = all.slice(1).map((e, i) => (e.date - all[i].date) / DAY).filter(n => n > 0);
  const cadenceDays = median(gaps);
  const age = all.length ? (cutoff - all[all.length - 1].date) / DAY : null;
  const months = new Set(all.map(e => new Date(e.date).toISOString().slice(0, 7))).size;
  const fresh = age !== null && age <= Math.min(90, Math.max(45, cadenceDays * 1.5));
  const recurring = recent.length >= 3 && weeks >= 2 && fresh;
  const longCycle = !recurring && all.length >= 3 && months >= 3 && cadenceDays >= 30 && fresh;
  const demandClass: DemandClass = recurring ? "habitual" : longCycle ? "ciclo_largo" : recent.length ? "ocasional" : "sin_demanda";
  const warnings: string[] = [];
  const orderMedian = median(all.map(e => e.quantity));
  const cap = all.length >= 3 ? orderMedian * 3 : Infinity;
  if (recent.some(e => e.quantity > cap)) warnings.push("Pedido excepcional: previsión limitada por cantidad habitual por pedido");
  const totals = [0, 0, 0], rawTotals = [0, 0, 0];
  for (const e of recent) {
    const bucket = Math.floor((cutoff - e.date - 1) / (30 * DAY));
    if (bucket >= 0 && bucket < 3) { totals[bucket] += Math.min(e.quantity, cap); rawTotals[bucket] += e.quantity; }
  }
  const [current, previous, older] = totals;
  let monthlyForecast = 0;
  if (recurring) {
    monthlyForecast = previous + older > 0 ? current * 0.6 + previous * 0.3 + older * 0.1 : current;
    if (older > 0 && previous >= older && current >= previous) monthlyForecast = current + Math.min(current - previous, current * 0.25);
    if (current > 0 && older > previous && previous > current) monthlyForecast = Math.max(current * 0.75, current + current - previous);
  } else if (longCycle) monthlyForecast = orderMedian * 30 / cadenceDays;
  monthlyForecast = clean(monthlyForecast);
  if (previous > 0 && current > previous * 1.5) warnings.push("Salto de demanda: revisar antes de extrapolar crecimiento");
  if (input.leadDays <= 0) warnings.push("Configurar plazo real del proveedor");
  if (input.physical <= 0 && all.length) warnings.push("Sin stock físico: las ventas pueden subestimar demanda; revisar faltantes");
  if ((input.stockoutDays ?? 0) > 0) warnings.push(`${input.stockoutDays} días con saldo no positivo en 90 días; no se inventa demanda perdida`);
  if ((input.returnedQuantity ?? 0) > 0) warnings.push("Historial neto de devoluciones comerciales");
  if (input.physical < 0) warnings.push("Saldo negativo: requiere conciliación de inventario");
  const horizonDays = Math.max(30, input.leadDays);
  const forecastDaily = monthlyForecast / 30;
  const demandHorizon = clean(forecastDaily * horizonDays);
  const safetyStock = clean(Math.max(input.minimum, monthlyForecast * 0.2));
  const target = Math.max(demandHorizon, input.reserved) + safetyStock;
  const eligible = recurring || longCycle || input.minimum > 0 || input.reserved > 0;
  // Negative historical balances are reviewed separately; they do not create fictitious demand.
  const deficit = eligible ? Math.max(0, target - Math.max(0, input.physical) - input.incoming) : 0;
  const pack = Math.max(1, input.pack);
  const suggestedQuantity = Math.ceil(clean(deficit / pack)) * pack;
  const coverDays = forecastDaily > 0 ? Math.max(0, input.physical - input.reserved) / forecastDaily : null;
  const uncoveredCommitment = Math.max(0, input.reserved - Math.max(0, input.physical) - input.incoming);
  const coverageRisk = input.incoming > 0 && ((input.minimum > 0 && input.physical <= 0) || input.reserved > Math.max(0, input.physical) || (coverDays !== null && coverDays <= Math.max(1, input.leadDays)));
  if (coverageRisk) warnings.push("Compra en tránsito sin fecha confirmada: verificar recepción para evitar faltante; no duplicar pedido");
  const priority = suggestedQuantity <= 0 && !coverageRisk ? null : coverageRisk || uncoveredCommitment > 0 || (input.minimum > 0 && input.physical <= 0) || (coverDays !== null && coverDays <= Math.max(1, input.leadDays)) ? "critico" as const : coverDays !== null && coverDays <= Math.max(7, input.leadDays + 6) ? "alto" as const : "medio" as const;
  const reason = uncoveredCommitment > 0 ? "Pedido confirmado sin cobertura" : input.minimum > 0 && !recurring && !longCycle ? "Mínimo estratégico configurado" : longCycle ? "Consumo recurrente de ciclo largo" : recurring ? "Demanda habitual y cobertura prevista" : demandClass === "ocasional" ? "Venta aislada o historial insuficiente: sin recompra automática" : "Sin demanda reciente suficiente";
  return { demandClass, monthlyForecast, forecastDaily, demandHorizon, horizonDays, safetyStock, suggestedQuantity, coverDays, coverageRisk, priority, reason, warnings, orders90: recent.length, weeks90: weeks, cadenceDays, sold30: rawTotals[0], soldPrevious30: rawTotals[1], sold90: rawTotals.reduce((a, b) => a + b, 0), lastSaleDate: all.length ? new Date(all[all.length - 1].date).toISOString().slice(0, 10) : null, daysSinceLastSale: age };
}
