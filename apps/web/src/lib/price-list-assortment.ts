/** null/undefined means the full catalog; an empty selection intentionally shows nothing. */
export function productAssortmentSql(productIds: readonly string[] | null | undefined, params: unknown[]): string {
  if (productIds == null) return "TRUE";
  params.push([...productIds]);
  return `p.id = ANY($${params.length}::uuid[])`;
}
