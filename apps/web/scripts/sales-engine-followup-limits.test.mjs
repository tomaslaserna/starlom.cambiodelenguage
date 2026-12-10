import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const leads = readFileSync(new URL("../src/lib/leads.ts", import.meta.url), "utf8");
const lists = readFileSync(new URL("../src/lib/price-list-followups.ts", import.meta.url), "utf8");

test("las agendas conservan sus límites normales pero admiten una lectura completa para el Motor", () => {
  assert.match(leads, /getLeadFollowupAgenda\([\s\S]*options:\s*\{\s*limit\?: number \| null\s*\}/);
  assert.match(leads, /const limit = options\.limit === undefined \? 10 : options\.limit/);
  assert.match(leads, /limit === null \? "" :/);

  assert.match(lists, /getPriceListFollowupSignals\([\s\S]*options:\s*\{\s*limit\?: number \| null\s*\}/);
  assert.match(lists, /const limit = options\.limit === undefined \? 12 : options\.limit/);
  assert.match(lists, /limit === null \? "" :/);
});

test("la lectura completa no impone un techo de 100 señales pendientes", () => {
  assert.doesNotMatch(leads, /Math\.min\([^\n]*100/);
  assert.doesNotMatch(lists, /Math\.min\([^\n]*100/);
});
