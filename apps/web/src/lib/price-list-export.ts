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

export function priceListPdfGroups<T extends { categoria: string; proveedor: string }>(
  listName: string,
  rows: T[],
  groupBy: PriceListGroupBy,
): Array<[string, T[]]> {
  if (listName.trim().toLocaleUpperCase("es") === "MINORISTA") {
    return rows.length ? [["Productos", rows]] : [];
  }
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = groupBy === "proveedor" ? row.proveedor : row.categoria;
    const bucket = groups.get(key) ?? [];
    bucket.push(row);
    groups.set(key, bucket);
  }
  return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], "es"));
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

function categoryKey(value: string) {
  return value.trim().normalize("NFKC").toLocaleLowerCase("es");
}

export function matchesSelectedCategory(category: string, selectedCategories: readonly string[]): boolean {
  const selected = normalizeCategories(selectedCategories);
  if (selected.length === 0) return true;
  const key = categoryKey(category);
  return selected.some((value) => categoryKey(value) === key);
}

export function retainAvailableCategories(requested: readonly string[], available: readonly string[]): string[] {
  const requestedKeys = new Set(normalizeCategories(requested).map(categoryKey));
  if (requestedKeys.size === 0) return [];
  return normalizeCategories(available).filter((category) => requestedKeys.has(categoryKey(category)));
}

function safeExportFilename(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

export function priceListFilename(listName: string, selectedCategories: readonly string[]): string {
  const selected = normalizeCategories(selectedCategories);
  const scope = selected.length === 1 ? `_${safeExportFilename(selected[0])}` : selected.length > 1 ? "_seleccion" : "";
  return `lista_precios_${safeExportFilename(listName)}${scope}.pdf`;
}

export function categoryScopeLabel(selectedCategories: readonly string[]): string {
  const selected = normalizeCategories(selectedCategories);
  return selected.length > 0 ? `Rubros: ${selected.join(", ")}` : "Catálogo completo";
}

export function netPriceLegend(): string {
  return "Precios netos expresados en pesos argentinos (ARS), sin IVA. Válidos hasta nuevo aviso o modificación de lista. Sujetos a disponibilidad de stock.";
}
