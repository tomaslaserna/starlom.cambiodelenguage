import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../src/${path}`, import.meta.url), "utf8");

test("seller profile renders a responsive evidence-backed score card", async () => {
  const component = await read("app/sales-engine/profile/vendor-score-card.tsx");
  const page = await read("app/sales-engine/profile/page.tsx");
  for (const label of ["Captación", "Reactivación", "Desarrollo de cartera", "Cobranza", "Evolución", "Factores recientes"]) assert.match(component, new RegExp(label));
  assert.match(component, /provisional/i);
  assert.match(component, /Datos insuficientes/);
  assert.match(component, /scoreHistory/);
  assert.match(component, /scoreDrivers/);
  assert.match(page, /VendorScoreCard/);
  assert.match(page, /dashboard\.score/);
});
