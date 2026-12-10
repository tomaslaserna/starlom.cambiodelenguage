import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const source = new URL("../src/lib/sales-race.ts", import.meta.url);

test("race query counts canonical delivered VAT-inclusive adjusted sales", async () => {
  const code = await readFile(source, "utf8");
  assert.match(code, /canonicalSalesSourceSql\("s"\)/);
  assert.match(code, /normalizedOrderStatusSql\("s"\)/);
  assert.match(code, /adjustedSalesAmountSql\("s\.total_amount", "s"\)/);
  assert.doesNotMatch(code, /netSalesAmountSql/);
  assert.match(code, /'entregado'/);
  assert.match(code, /sales_race_participants/);
  assert.match(code, /JOIN usuario_empresa ue ON ue\.id_usuario = p\.id/);
  assert.doesNotMatch(code, /\bp\.empresa_id/);
  assert.match(code, /JOIN clients c ON c\.id = s\.client_id AND c\.empresa_id = s\.empresa_id/);
  assert.match(code, /c\.origin_seller_id::text/);
  assert.match(code, /GROUP BY[\s\S]*c\.origin_seller_id/);
  assert.doesNotMatch(code, /GROUP BY[\s\S]*s\.seller_id/);
});

test("monthly goal rolls over idempotently and updates with an audit event", async () => {
  const code = await readFile(source, "utf8");
  assert.match(code, /ON CONFLICT \(empresa_id, period\) DO NOTHING/i);
  assert.match(code, /ORDER BY period DESC/i);
  assert.match(code, /event_type/i);
  assert.match(code, /updateSalesRaceGoal/);
  assert.match(code, /FOR UPDATE/i);
});
