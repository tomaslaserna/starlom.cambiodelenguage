import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

import { CUSTOMER_MISSION_LOOKUP_SQL } from "../src/lib/sales-mission-queries.ts";

test("permite programar el recontacto de un cliente inactivo que aparece en reactivación", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TABLE clients (
        id uuid PRIMARY KEY,
        empresa_id bigint NOT NULL,
        active boolean NOT NULL
      );
      INSERT INTO clients (id, empresa_id, active)
      VALUES ('030fdea8-ca29-48c8-8769-3b63706a9486', 1, false);
    `);

    const result = await db.query(CUSTOMER_MISSION_LOOKUP_SQL, [
      "030fdea8-ca29-48c8-8769-3b63706a9486",
      1,
    ]);

    assert.deepEqual(result.rows, [{ id: "030fdea8-ca29-48c8-8769-3b63706a9486" }]);
  } finally {
    await db.close();
  }
});
