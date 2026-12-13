import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
const compiled = {exports:{}};
const format = readFileSync(new URL('../src/lib/format.ts', import.meta.url),'utf8');
Function('module','exports',ts.transpileModule(format,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(compiled,compiled.exports);
const page = readFileSync(new URL('../src/app/administration/obligations/payment-panel.tsx', import.meta.url), 'utf8');
assert.match(page, /const initialAmount = saved\?\.amount \?\? displayAmount\(row\.balance \?\? 0\)/);
const suggested = (balance) => balance.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
test('supplier payment suggestion preserves outstanding cents including prior schedules', () => {
 for (const [balance, scheduledAmount, expected] of [[99370.80,0,99370.80],[198741.60,99370.80,99370.80],[100.01,100,0.01],[100.99,0,100.99]]) {
  const outstanding = balance - scheduledAmount;
  assert.equal(Number(compiled.exports.normalizeCurrencyInput(suggested(outstanding),true).raw), expected);
 }
});
