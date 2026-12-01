export const CUSTOMER_MISSION_LOOKUP_SQL = `
  SELECT id::text
    FROM clients
   WHERE id = $1::uuid AND empresa_id = $2
   LIMIT 1
`;
