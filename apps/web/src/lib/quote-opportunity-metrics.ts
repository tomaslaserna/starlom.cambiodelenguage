export function quoteOpportunityMetrics<T extends { valid?: boolean; total: number }>(quotes: T[]) {
  return quotes.reduce(
    (metrics, quote) => {
      if (quote.valid === false) return metrics;
      return {
        activeCount: metrics.activeCount + 1,
        activeTotal: metrics.activeTotal + quote.total,
      };
    },
    { activeCount: 0, activeTotal: 0 },
  );
}
