import { saleReservesStockSql } from "@/lib/order-status";

function identifier(value: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) throw new Error("Invalid stock SQL identifier");
  return value;
}

/** Única definición del saldo físico. Los movimientos desconocidos no alteran existencias. */
export function stockMovementDeltaSql(alias = "sm") {
  const a = identifier(alias);
  return `CASE WHEN ${a}.movement_type IN ('entrada_compra', 'ajuste_positivo') THEN ${a}.quantity
    WHEN ${a}.movement_type IN ('salida_venta', 'ajuste_negativo') THEN -${a}.quantity ELSE 0 END`;
}

export function physicalStockSql(product = "p") {
  const p = identifier(product);
  return `(SELECT COALESCE(SUM(${stockMovementDeltaSql()}), 0) FROM stock_movements sm
    WHERE sm.empresa_id = ${p}.empresa_id AND sm.product_id = ${p}.id)`;
}

/** Reservas confirmadas que aún no tuvieron salida física. Excluye el pedido que se edita. */
export function reservedStockSql(product = "p", excludedSale = "NULL") {
  const p = identifier(product);
  if (!/^(NULL|\$[1-9][0-9]*)$/.test(excludedSale)) throw new Error("Invalid excluded sale parameter");
  return `(SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si
    JOIN sales s ON s.id = si.sale_id AND s.empresa_id = si.empresa_id
    WHERE si.empresa_id = ${p}.empresa_id AND si.product_id = ${p}.id
      AND ${saleReservesStockSql("s")}
      AND (${excludedSale}::uuid IS NULL OR s.id <> ${excludedSale}::uuid))`;
}

/** Tránsito pendiente de ingreso. Una recepción parcial descuenta sólo lo ya ingresado. */
export function pendingPurchaseStockSql(product = "p") {
  const p = identifier(product);
  return `(SELECT COALESCE(SUM(GREATEST(0, incoming.quantity - COALESCE(received.quantity, 0))), 0)
    FROM (
      SELECT pi.purchase_id, SUM(pi.quantity) AS quantity FROM purchase_items pi
      JOIN purchases pu ON pu.id = pi.purchase_id AND pu.empresa_id = pi.empresa_id
      WHERE pi.empresa_id = ${p}.empresa_id AND pi.product_id = ${p}.id
        AND pu.status IN ('pendiente', 'recibida')
        AND LOWER(REPLACE(COALESCE(pu.purchase_type, ''), '-', '_')) NOT IN
          ('solicitud', 'solicitud_compra', 'solicitud de compra')
      GROUP BY pi.purchase_id
    ) incoming
    LEFT JOIN LATERAL (
      SELECT SUM(sm.quantity) AS quantity FROM stock_movements sm
      WHERE sm.empresa_id = ${p}.empresa_id AND sm.product_id = ${p}.id
        AND sm.purchase_id = incoming.purchase_id AND sm.movement_type = 'entrada_compra'
    ) received ON true)`;
}

export function stockBalanceJoinsSql(product = "p", excludedSale = "NULL") {
  return `LEFT JOIN LATERAL (SELECT ${physicalStockSql(product)} AS physical,
      ${reservedStockSql(product, excludedSale)} AS reserved,
      ${pendingPurchaseStockSql(product)} AS incoming) stock_balance ON true`;
}
