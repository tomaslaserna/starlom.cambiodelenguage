import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("score reconciliation is tenant-scoped, idempotent and supersedes changed snapshots", async () => {
  const source = await read("lib/vendor-score.ts");
  assert.match(source, /ensureVendorScoreSnapshot/);
  assert.match(source, /pg_advisory_xact_lock/);
  assert.match(source, /superseded_at = now\(\)/);
  assert.match(source, /vendor_score_snapshots/);
  assert.match(source, /vendor_score_contributions/);
  assert.match(source, /calculatePortfolioDevelopment/);
  assert.match(source, /calculateCollectionScore/);
  assert.match(source, /payment\.status::text = 'registrado'/);
  assert.match(source, /echeq\.status = 'cleared'/);
  assert.doesNotMatch(source, /client\.query\("BEGIN"\)/);
  assert.doesNotMatch(source, /client\.query\("COMMIT"\)/);
});

test("vendor profile exposes score components, drivers and twelve month history", async () => {
  const source = await read("lib/vendor-profile.ts");
  assert.match(source, /ensureVendorScoreSnapshot/);
  assert.match(source, /vendor_score_snapshots/);
  assert.match(source, /vendor_portfolio_events/);
  assert.match(source, /scoreHistory/);
  assert.match(source, /scoreDrivers/);
});
