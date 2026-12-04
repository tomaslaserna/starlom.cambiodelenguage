// Pure helpers for the configurable price-list PDF export. No DB or "@/"
// imports so it can be unit-tested with `node --test`.

export type PriceListStock = "con" | "todos";
export type PriceListGroupBy = "categoria" | "proveedor";

export function normalizeStock(value: string | null | undefined): PriceListStock {
  return value === "con" ? "con" : "todos";
}

export function normalizeGroupBy(value: string | null | undefined): PriceListGroupBy {
  return value === "proveedor" ? "proveedor" : "categoria";
}

export function normalizeCategories(values: readonly string[]): string[] {
  const cleaned = values
    .map((value) => value.trim())
    .filter((value) => value.length > 0 && value.length <= 80);
  if (cleaned.some((value) => value === "__all__")) {
    return [];
  }
  const unique = new Map<string, string>();
  for (const value of cleaned) {
    const key = value.normalize("NFKC").toLocaleLowerCase("es");
    if (!unique.has(key)) unique.set(key, value);
    if (unique.size >= 20) break;
  }
  return Array.from(unique.values());
}

export function appendSelectedCategories(params: URLSearchParams, values: readonly string[]) {
  params.delete("category");
  for (const category of normalizeCategories(values)) params.append("category", category);
}

export function nextCategorySelection(current: readonly string[], category: string, selected: boolean): string[] {
  const normalized = normalizeCategories(current);
  if (selected) return normalizeCategories([...normalized, category]);
  const key = category.trim().normalize("NFKC").toLocaleLowerCase("es");
  return normalized.filter((value) => value.normalize("NFKC").toLocaleLowerCase("es") !== key);
}

export function netPriceLegend(): string {
  return "Precios netos expresados en pesos argentinos (ARS), sin IVA. Válidos hasta nuevo aviso o modificación de lista. Sujetos a disponibilidad de stock.";
}
