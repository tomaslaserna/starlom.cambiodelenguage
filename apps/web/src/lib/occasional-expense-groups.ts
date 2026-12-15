export type OccasionalExpenseEntry = {
  costId: string;
  concept: string;
  detail: string;
  date: string;
  gross: number;
  recognized: number;
  vatCredit: number;
  settlement: "paid" | "pending";
  [key: string]: unknown;
};

function conceptKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-AR")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function displayConcept(value: string) {
  const compact = value.trim().replace(/\s+/g, " ");
  return compact ? compact[0].toLocaleUpperCase("es-AR") + compact.slice(1).toLocaleLowerCase("es-AR") : "Sin concepto";
}

function sumMoney(values: number[]) {
  return values.reduce((total, value) => total + Math.round(value * 100), 0) / 100;
}

export function groupOccasionalExpenses<T extends OccasionalExpenseEntry>(entries: T[]) {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const key = conceptKey(entry.concept) || "sin concepto";
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups].map(([key, grouped]) => ({
    key,
    concept: displayConcept(grouped[0].concept),
    gross: sumMoney(grouped.map((entry) => entry.gross)),
    recognized: sumMoney(grouped.map((entry) => entry.recognized)),
    vatCredit: sumMoney(grouped.map((entry) => entry.vatCredit)),
    settlement: grouped.every((entry) => entry.settlement === "paid")
      ? "paid" as const
      : grouped.every((entry) => entry.settlement === "pending")
        ? "pending" as const
        : "mixed" as const,
    entries: grouped,
  }));
}
