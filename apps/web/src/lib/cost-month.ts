export const MIN_COST_MONTH = "2000-01";
export const MAX_COST_MONTH = "2099-12";

export function validCostMonth(value: unknown, minimum = MIN_COST_MONTH) {
  return typeof value === "string" && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) && value >= minimum
    ? value
    : undefined;
}
