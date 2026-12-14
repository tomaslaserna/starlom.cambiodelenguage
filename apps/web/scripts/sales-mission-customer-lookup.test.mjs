import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import {
  CUSTOMER_MISSION_LOOKUP_SQL,
  CUSTOMER_RECONTACT_HISTORY_SQL,
} from "../src/lib/sales-mission-queries.ts";

test("permite programar el recontacto de un cliente inactivo que aparece en reactivación", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE clients (
        id uuid PRIMARY KEY,
        empresa_id bigint NOT NULL,
        active boolean NOT NULL
      );
      CREATE TABLE sales (
        client_id uuid NOT NULL,
        empresa_id bigint NOT NULL,
        sale_date date,
        order_status text,
        status text
      );
      INSERT INTO clients (id, empresa_id, active)
      VALUES ('030fdea8-ca29-48c8-8769-3b63706a9486', 1, false);
      INSERT INTO sales (client_id, empresa_id, sale_date, order_status)
      VALUES ('030fdea8-ca29-48c8-8769-3b63706a9486', 1, '2026-10-01', 'entregado');
    `);

    const result = await db.query(CUSTOMER_MISSION_LOOKUP_SQL, [
      "030fdea8-ca29-48c8-8769-3b63706a9486",
      1,
    ]);

    assert.deepEqual(result.rows, [{ id: "030fdea8-ca29-48c8-8769-3b63706a9486" }]);

    const dismissal = await db.query(CUSTOMER_RECONTACT_HISTORY_SQL, [
      "030fdea8-ca29-48c8-8769-3b63706a9486",
      1,
    ]);
    assert.deepEqual(dismissal.rows, [{ dates: ["2026-10-01"] }]);
  } finally {
    await db.close();
  }
});
