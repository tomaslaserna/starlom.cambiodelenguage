import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
function load(path, aliases = {}) {
  const output = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const loadedModule = { exports: {} };
  Function('require', 'module', 'exports', output)(name => aliases[name] ?? require(name), loadedModule, loadedModule.exports);
  return loadedModule.exports;
}
const rhythm = load('../src/lib/customer-rhythm.ts');
const stats = load('../src/lib/customer-database-stats.ts', {
  '@/lib/db': {}, '@/lib/order-status': {}, '@/lib/sales-source-sql': {}, '@/lib/timezone': {}, '@/lib/customer-rhythm': rhythm,
});
function walk(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(walk);
  return [node, ...walk(node.props?.children)];
}

test('status cards filter the scoped directory, preserve context, reset pagination and toggle off', async () => {
  const activity = stats.summarizeCustomerActivity([
    { client_id: 'active', enabled: false, dates: ['2026-12-01', '2026-12-15'] },
    { client_id: 'risk', enabled: true, dates: ['2026-12-01', '2026-12-09'] },
    { client_id: 'lost', enabled: true, dates: ['2026-10-01', '2026-10-08'] },
    { client_id: 'new', enabled: true, dates: [] },
    { client_id: 'habitual', enabled: true, dates: ['2026-09-20', '2026-10-20', '2026-11-20', '2026-12-15'] },
  ], '2026-12-22');
  let selectedIds;
  const aliases = {
    'next/link': 'a',
    '@/components/ui': Object.fromEntries(['Button', 'ButtonLink', 'Card', 'DataTable', 'DataTableBody', 'DataTableCell', 'DataTableHead', 'DataTableHeader', 'DataTableRow', 'EmptyState', 'Field', 'Input', 'PageHeader', 'Select', 'StatCard', 'StatusBadge', 'Textarea', 'Toolbar'].map(name => [name, name])),
    '@/components/customer-reputation': { CustomerReputation: 'Reputation' },
    '@/components/module-page': { ModulePage: 'ModulePage' },
    '@/components/pagination-links': { PaginationLinks: 'PaginationLinks' },
    '@/app/customers/actions': {},
    '@/lib/customer-access': { customerAccessIds: async () => ['active', 'risk', 'lost', 'new', 'habitual'] },
    '@/lib/customer-reputation': { customerReputations: async () => ({}) },
    '@/lib/catalog': { listCustomers: async input => {
      selectedIds = input.customerIds;
      return { data: [], meta: { query: input.query, page: 1, totalPages: 1 } };
    } },
    '@/lib/catalog-management': { CUSTOMER_RECEIPT_OPTIONS: [] },
    '@/lib/customer-segments': load('../src/lib/customer-segments.ts'),
    '@/lib/fast-data': { fastOr: async promise => promise },
    '@/lib/fiscal-conditions': { FISCAL_CONDITION_OPTIONS: [] },
    '@/lib/format': { formatDate: String, formatNumber: String },
    '@/lib/pricing': { listPriceLists: async () => [] },
    '@/lib/auth': { requireStaffSession: async () => ({ companyId: 1 }) },
    '@/lib/page-auth': { requirePagePermission: async () => {} },
    '@/lib/route-auth': { sessionAllows: async () => false },
    '@/lib/navigation': { getNavigationAuthorization: async () => ({}) },
    '@/lib/customer-database-stats': { ...stats, getCustomerDatabaseActivity: async () => activity },
  };
  const Page = load('../src/app/customers/page.tsx', aliases).default;
  const render = async (status, habitual) => walk(await Page({ searchParams: Promise.resolve({ q: 'Casa', segment: 'Restaurante', portfolio: 'minorista', page: '8', status, habitual }) }));
  const nodes = await render('riesgo');
  assert.deepEqual(selectedIds, ['risk']);
  const cards = nodes.filter(n => n.type === 'a' && n.props['aria-label']?.endsWith('Filtrar clientes'));
  assert.equal(cards.length, 5);
  const values = nodes.filter(n => n.type === 'StatCard').map(n => [n.props.label, n.props.value]);
  assert.deepEqual(values, [['Total de clientes', '5'], ['Activos', '2'], ['En riesgo', '1'], ['Inactivos', '2'], ['Habituales', '1']]);
  for (const card of cards) {
    const url = new URL(card.props.href, 'https://example.test');
    assert.equal(url.searchParams.get('q'), 'Casa');
    assert.equal(url.searchParams.get('portfolio'), 'minorista');
    assert.equal(url.searchParams.get('segment'), 'Restaurante');
    assert.equal(url.searchParams.has('page'), false);
    assert.equal(url.searchParams.has('commercial'), false);
  }
  const risk = cards.find(n => n.props['aria-label'].startsWith('En riesgo:'));
  assert.equal(risk.props['aria-current'], 'true');
  assert.equal(new URL(risk.props.href, 'https://example.test').searchParams.has('status'), false);
  const active = cards.find(n => n.props['aria-label'].startsWith('Activos:'));
  assert.equal(new URL(active.props.href, 'https://example.test').searchParams.get('status'), 'activo');
  assert.equal(nodes.filter(n => n.type === 'Select' && n.props.name === 'commercial').length, 0);
  await render('activo'); assert.deepEqual(selectedIds, ['active', 'habitual']);
  await render('inactivo'); assert.deepEqual(selectedIds, ['lost', 'new']);
  const habitualNodes = await render('inactivo', '1');
  assert.deepEqual(selectedIds, ['habitual'], 'habituales siempre es un subconjunto de activos');
  const habitualCards = habitualNodes.filter(n => n.type === 'a' && n.props['aria-label']?.endsWith('Filtrar clientes'));
  const habitualCard = habitualCards.find(n => n.props['aria-label'].startsWith('Habituales:'));
  assert.equal(habitualCard.props['aria-current'], 'true');
  assert.equal(new URL(habitualCard.props.href, 'https://example.test').searchParams.has('habitual'), false);
  const lostCard = habitualCards.find(n => n.props['aria-label'].startsWith('Inactivos:'));
  const lostUrl = new URL(lostCard.props.href, 'https://example.test');
  assert.equal(lostUrl.searchParams.get('status'), 'inactivo');
  assert.equal(lostUrl.searchParams.has('habitual'), false);
  const pagination = habitualNodes.find(n => n.type === 'PaginationLinks');
  assert.equal(pagination.props.extraParams.habitual, '1');
  assert.equal(pagination.props.extraParams.status, 'activo');
  await render(undefined); assert.deepEqual(selectedIds, ['active', 'risk', 'lost', 'new', 'habitual']);
});
