import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const webRoot = new URL("../", import.meta.url);

function read(relativePath) {
  return readFileSync(new URL(relativePath, webRoot), "utf8");
}

test("Administration action panels are labelled, keyboard closable and scroll without moving the page behind them", () => {
  const source = read("src/app/administration/administration-action-panel.tsx");

  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /aria-labelledby=/);
  assert.match(source, /document\.body\.style\.overflow\s*=\s*"hidden"/);
  assert.match(source, /overflow-y-auto/);
  assert.match(source, /overscroll-contain/);
  assert.match(source, /100dvh|94dvh/);
  assert.match(source, /event\.key\s*===\s*"Escape"/);
  assert.match(source, /event\.key\s*!==\s*"Tab"/);
  assert.match(source, /aria-label="Cerrar/);
  assert.match(source, /focus\(\)/);
});

test("Every daily write flow uses the responsive action panel and keeps its primary action visible", () => {
  for (const path of [
    "src/app/administration/results/occasional-expense-panel.tsx",
    "src/app/administration/treasury/account-panel.tsx",
    "src/app/administration/treasury/movement-panel.tsx",
    "src/app/administration/treasury/transfer-panel.tsx",
    "src/app/administration/obligations/payment-panel.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /AdministrationActionPanel/, `${path} uses the shared accessible panel`);
    assert.match(source, /sticky bottom-0/, `${path} keeps the primary action visible on mobile`);
  }
});

test("wide operational information is rendered as responsive cards instead of a desktop-only table", () => {
  const treasury = read("src/app/administration/treasury/treasury-workspace.tsx");
  const obligations = read("src/app/administration/obligations/obligations-workspace.tsx");

  assert.match(treasury, /<article/);
  assert.match(treasury, /sm:grid-cols/);
  assert.doesNotMatch(treasury, /<DataTable/);
  assert.match(obligations, /<article/);
  assert.match(obligations, /lg:grid-cols/);
  assert.doesNotMatch(obligations, /<DataTable/);
});

test("the legacy Administration implementations are gone and the local preview uses a canonical route", () => {
  assert.equal(existsSync(new URL("src/app/administration/administration-demo.tsx", webRoot)), false);
  assert.equal(existsSync(new URL("src/app/administration/treasury-workspace.tsx", webRoot)), false);
  assert.equal(existsSync(new URL("src/app/administration/legacy-workspace.tsx", webRoot)), false);

  const preview = read("src/app/preview/administration/page.tsx");
  assert.match(preview, /redirect\("\/administration"\)/);
  assert.doesNotMatch(preview, /TreasuryWorkspace|administration-preview\.json/);
});
