import { normalizedOrderStatusSql } from "./order-status.ts";

export const CUSTOMER_MISSION_LOOKUP_SQL = `
  SELECT id::text
    FROM clients
   WHERE id = $1::uuid AND empresa_id = $2
   LIMIT 1
`;

export const CUSTOMER_RECONTACT_HISTORY_SQL = `
  SELECT COALESCE(array_agg(DISTINCT s.sale_date ORDER BY s.sale_date)
                    FILTER (WHERE s.sale_date IS NOT NULL), '{}'::date[])::text[] AS dates
    FROM clients c
    LEFT JOIN sales s
      ON s.client_id = c.id
     AND s.empresa_id = c.empresa_id
     AND ${normalizedOrderStatusSql("s")} = 'entregado'
   WHERE c.id = $1::uuid AND c.empresa_id = $2
   GROUP BY c.id
`;
