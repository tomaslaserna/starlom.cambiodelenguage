import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(relative, aliases = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  Function('require', 'module', 'exports', compiled)(name => aliases[name] ?? require(name), mod, mod.exports);
  return mod.exports;
}
const format = load('../src/lib/format.ts');
const { pdfDate } = load('../src/lib/pdf/renderer.ts', { '../format': format });
const { documentFilename } = load('../src/lib/pdf/document-filename.ts', { '../timezone': load('../src/lib/timezone.ts') });

test('screen and PDF formatters accept PostgreSQL Date values without changing the instant', () => {
  const date = new Date('2026-12-22T02:30:00.000Z');
  const before = date.getTime();
  assert.equal(format.formatDate(date), '21/12/2026');
  assert.equal(format.formatDateTime(date), '21/12/2026 · 23:30');
  assert.equal(pdfDate(date), '21/12/2026');
  assert.equal(date.getTime(), before);
});

test('all supported database timestamp strings match the Date equivalent', () => {
  for (const value of ['2026-12-22T02:30:00.000Z', '2026-12-22 02:30:00+00', '2026-12-21 23:30:00-03', '2026-12-22 02:30:00.000000+00']) {
    assert.equal(format.formatDate(value), '21/12/2026', value);
    assert.equal(format.formatDateTime(value), '21/12/2026 · 23:30', value);
    assert.equal(pdfDate(value), '21/12/2026', value);
  }
});

test('date-only business dates retain their day in screens and PDFs', () => {
  for (const date of ['2026-01-01', '2026-07-02', '2026-12-31']) {
    const expected = date.split('-').reverse().map(Number).join('/');
    assert.equal(format.formatDate(date), expected);
    assert.equal(pdfDate(date), expected);
    assert.equal(format.formatDateTime(date), `${date.split('-').reverse().join('/')} · 00:00`);
  }
});

test('missing and invalid Dates have safe text fallbacks', () => {
  for (const value of [null, undefined, '', new Date(NaN)]) {
    assert.equal(format.formatDate(value), '-');
    assert.equal(format.formatDateTime(value), '-');
    assert.equal(pdfDate(value, 'SIN FECHA'), 'SIN FECHA');
  }
  assert.equal(format.formatDate('fecha ilegible'), 'fecha ilegible');
  assert.equal(format.formatDateTime('fecha ilegible'), 'fecha ilegible');
  assert.equal(pdfDate('fecha ilegible'), 'fecha ilegible');
});

test('display dates are independent of server/browser timezone', () => {
  const source = ts.transpileModule(readFileSync(new URL('../src/lib/format.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const zone of ['UTC', 'America/Argentina/Buenos_Aires', 'America/Los_Angeles', 'Asia/Tokyo']) {
    const program = `const module = {exports:{}}; const exports = module.exports; ${source}\n console.log(JSON.stringify([exports.formatDate('2026-07-02'), exports.formatDateTime('2026-07-02'), exports.formatDate(new Date('2026-07-03T01:09:00Z'))]));`;
    const output = execFileSync(process.execPath, ['-e', program], { env: {...process.env, TZ: zone}, encoding:'utf8' });
    assert.deepEqual(JSON.parse(output), ['2/7/2026', '02/07/2026 · 00:00', '2/7/2026'], zone);
  }
});


test('PDF filenames accept database dates, preserve Argentina date, and handle invalid dates', () => {
  const date = new Date('2026-12-22T02:30:00Z');
  assert.equal(documentFilename('PRP', 'P-0230', 'Cliente', date), 'PRP-P-0230-CLIENTE-21-12-26.pdf');
  assert.equal(documentFilename('PRP', 'P-0230', 'Cliente', '2026-12-22'), 'PRP-P-0230-CLIENTE-22-12-26.pdf');
  for (const invalid of [null, undefined, new Date(NaN)]) {
    assert.equal(documentFilename('PRP', 'P-0230', 'Cliente', invalid), 'PRP-P-0230-CLIENTE-SIN FECHA.pdf');
  }
});
