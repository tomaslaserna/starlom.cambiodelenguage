import type { PriceListKey } from "@/lib/order-pricing";

export function priceSqlExpression(key: PriceListKey) {
  switch (key) {
    case "0":
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.precio_0, 1), 2)";
    case "2":
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.precio_2, 1), 2)";
    case "3":
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.precio_3, 1), 2)";
    case "4":
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.margen_minorista, 1), 2)";
    case "rev":
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.margen_minorista, 1), 2)";
    case "1":
    default:
      return "ROUND(COALESCE(p.cost, 0) * COALESCE(m.precio_1, 1), 2)";
  }
}

export function dynamicPriceSqlExpression(_key: PriceListKey, selectedMarginAlias = "selected_margin") {
  const factor = `CASE WHEN p.category_code = 'OFI'
    THEN COALESCE((SELECT office_anchor.precio_2 FROM margenes office_anchor
      WHERE office_anchor.empresa_id = p.empresa_id AND office_anchor.codigo = 'OFI' LIMIT 1), 0)
    ELSE COALESCE(${selectedMarginAlias}.multiplicador, 0) END`;
  return `
    COALESCE(
      NULLIF(ROUND(COALESCE(p.cost, 0) * (${factor}), 2), 0),
      0
    )
  `;
}

export function productMarginCodeExpression(alias = "p") {
  return `CASE
    WHEN NULLIF(REGEXP_REPLACE(UPPER(COALESCE(${alias}.category_code, '')), '[^A-Z0-9]', '', 'g'), '') IS NOT NULL
      THEN LEFT(REGEXP_REPLACE(UPPER(${alias}.category_code), '[^A-Z0-9]', '', 'g'), 10)
    ELSE 'CAT' || UPPER(SUBSTRING(MD5(COALESCE(${alias}.category, 'Sin categoria')) FROM 1 FOR 7))
  END`;
}

/** Active prices for the order form and read-only previews. Requires products alias p. */
export function orderPriceMapJoin() {
  return `LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(
        lp.nombre,
        ${dynamicPriceSqlExpression("1", "ml").trim()}
      ) AS list_prices
      FROM listas_precio lp
      LEFT JOIN margenes_listas ml
        ON ml.empresa_id = lp.empresa_id
       AND ml.lista_id = lp.id
       AND ml.codigo = ${productMarginCodeExpression("p")}
      WHERE lp.empresa_id = p.empresa_id AND lp.activa = 1
        AND (lp.blocked_until IS NULL OR lp.blocked_until < CURRENT_DATE)
    ) price_map ON true`;
}
