export type SalesMissionResolution = "completed" | "already_customer" | "service_rejected";
export type CustomerRecontactDismissalReason = Exclude<SalesMissionResolution, "completed">;

export function customerRecontactReviewDays(purchaseDates: string[]) {
  const dates = [...new Set(purchaseDates)]
    .map((value) => Date.parse(`${value.slice(0, 10)}T12:00:00Z`))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  if (dates.length < 2) return 30;
  const intervals = dates.slice(1).map((value, index) => (value - dates[index]) / 86_400_000);
  const average = intervals.reduce((total, value) => total + value, 0) / intervals.length;
  return Math.min(90, Math.max(7, Math.round(average)));
}
