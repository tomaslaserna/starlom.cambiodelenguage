import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, dirname } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const src = fileURLToPath(new URL("../src/", import.meta.url));
const path = "/sales-engine/pipeline";
const owner = "seller-1";
const leadId = "10000000-0000-4000-8000-000000000001";
const quoteId = "10000000-0000-4000-8000-000000000002";
const accountId = "10000000-0000-4000-8000-000000000003";
const filters = { from: "2026-12-01", to: "2026-12-31" };
const signal = {
  id: `lead:${leadId}`, source: "lead", documentId: leadId, documentNumber: null,
  clientId: null, convertedClientId: null, relatedQuoteId: null, accountName: "Estación Norte",
  phone: "", email: "", leadStage: "contactado", quoteStatus: null, quoteExpiresOn: null,
  amount: null, createdAt: "2026-10-01", stageChangedAt: "2026-12-03", closedAt: null,
  nextFollowupOn: "2026-12-12", clientOwnerId: null, clientOwnerName: null, leadSellerId: owner,
  leadSellerName: "Ana Ruiz", documentSellerId: null, documentSellerName: null,
  href: `/crm/oportunidades/lead/${leadId}`, reliableStageDate: false,
};
const activeLead = {
  key: "lead", accountName: "Estación Norte", stage: "conversacion", value: null, responsibleId: owner,
  responsibleName: "Ana Ruiz", primary: signal, related: [], ageDays: 10, approximateAge: true,
  nextFollowupOn: "2026-12-12", overdue: true, customerId: null, leadId, quoteId: null,
};
const quote = {
  ...signal, id: `quote:${quoteId}`, source: "quote", documentId: quoteId, documentNumber: "P-104",
  href: `/crm/oportunidades/quote/${quoteId}`, clientId: accountId, quoteStatus: "pendiente",
  leadStage: null, amount: 125.5,
};
const activeQuote = {
  ...activeLead, key: "quote", stage: "presupuestado", value: 125.5, primary: quote,
  related: [signal], customerId: accountId, quoteId,
};
const acceptedQuote = {
  ...activeQuote, key: "accepted-quote", accountName: "Lavadero Centro", stage: "ganado",
  primary: { ...quote, quoteStatus: "aceptada", closedAt: "2026-12-20" }, related: [],
};
const result = {
  filters, opportunities: [activeLead, activeQuote],
  stageTotals: { conversacion: { count: 1, amount: 0 }, presupuestado: { count: 1, amount: 125.5 } },
  metrics: { openCount: 2, openAmount: 125.5, wonCount: 0, wonAmount: 0, lostCount: 0, lostAmount: 0, quoteConversion: 1, leadConversion: null },
  sellers: [{ id: owner, name: "Ana Ruiz" }], canFilterBySeller: true,
  conversionDetails: { quote: [acceptedQuote], lead: [] },
  manageableLeadIds: [leadId], accessibleCustomerIds: [accountId],
};
const permissions = { canCreateQuote: true, canRejectQuote: true, canReadCustomer: true };

function loader(mocks = {}) {
  const cache = new Map();
  function load(specifier, from = src) {
    if (Object.hasOwn(mocks, specifier)) return mocks[specifier];
    if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return require(specifier);
    const base = specifier.startsWith("@/") ? resolve(src, specifier.slice(2)) : resolve(from, specifier);
    const file = [`${base}.tsx`, `${base}.ts`, resolve(base, "index.ts")].find(existsSync);
    assert.ok(file, `Missing source for ${specifier}`);
    if (cache.has(file)) return cache.get(file).exports;
    const compiled = { exports: {} };
    cache.set(file, compiled);
    const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    });
    Function("require", "module", "exports", outputText)((name) => load(name, dirname(file)), compiled, compiled.exports);
    return compiled.exports;
  }
  return load;
}

function renderBoard(data = result, detail, allowed = permissions, page) {
  const load = loader({
    "./actions": {},
    "../actions": {},
    "next/navigation": { useRouter: () => ({}) },
  });
  const { SalesPipelineBoard } = load("@/app/sales-engine/pipeline/sales-pipeline-board");
  return renderToStaticMarkup(createElement(SalesPipelineBoard, { data, detail, permissions: allowed, page }));
}

function hrefs(html) {
  return [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => new URL(href.replaceAll("&amp;", "&"), "https://erp.test"));
}

test("el Embudo exige CRM antes de leer los datos y pasa filtros normalizados al lector", async () => {
  const session = { userId: owner };
  let crm = false;
  const denied = Error("redirect /");
  const queries = [];
  const normalized = { ...filters, stage: "ganado" };
  const load = loader({
    "next/navigation": { redirect: (href) => { assert.equal(href, "/"); throw denied; } },
    "@/components/module-page": { ModulePage() {} },
    "@/lib/auth": { requireStaffSession: async () => session },
    "@/lib/route-auth": {
      sessionCanUseCrm: async (actual) => { assert.equal(actual, session); return crm; },
      sessionAllows: async () => false,
    },
    "@/lib/sales-pipeline": {
      normalizeSalesPipelineFilters: (params) => { assert.deepEqual(params, { stage: ["ganado", "perdido"] }); return normalized; },
      getSalesPipeline: async (...args) => { queries.push(args); return result; },
    },
    "./sales-pipeline-board": { SalesPipelineBoard() {}, normalizePipelineDetail: () => undefined },
  });
  const { default: page } = load("@/app/sales-engine/pipeline/page");
  const props = { searchParams: Promise.resolve({ stage: ["ganado", "perdido"] }) };
  await assert.rejects(page(props), (error) => error === denied);
  assert.deepEqual(queries, []);
  crm = true;
  const rendered = await page(props);
  assert.equal(rendered.props.title, "Embudo comercial");
  assert.deepEqual(queries, [[session, normalized]]);
});

test("las métricas tienen enlaces a su detalle y la conversión sin datos explica su estado", () => {
  const html = renderBoard({ ...result, filters: { ...filters, sellerId: owner, query: "norte", source: "lead", stage: "conversacion" } });
  for (const label of ["Oportunidades abiertas", "Monto abierto cotizado", "Ganadas", "Perdidas", "Conversión de presupuestos", "Conversión de leads", "Sin base suficiente"]) {
    assert.ok(html.includes(label), label);
  }
  for (const [key, view] of [["detail", "open"], ["detail", "quoted"], ["stage", "ganado"], ["stage", "perdido"], ["detail", "quote-conversion"], ["detail", "lead-conversion"]]) {
    const link = hrefs(html).find((url) => url.searchParams.get(key) === view && !url.searchParams.has("query"));
    assert.equal(link?.pathname, path, view);
    assert.equal(link.searchParams.get("from"), "2026-12-01");
    assert.equal(link.searchParams.get("to"), "2026-12-31");
    assert.equal(link.searchParams.get("sellerId"), owner);
    assert.equal(link.searchParams.has("source"), false);
    assert.equal(link.hash, "#pipeline-detail");
  }
  const drilldown = renderBoard(result, "quote-conversion");
  assert.match(drilldown, /Lavadero Centro/);
  assert.match(drilldown, /Aceptado/);
  assert.doesNotMatch(drilldown, /Estación Norte/);
  assert.doesNotMatch(renderBoard(result, "quoted"), /Sin monto cotizado/);
});

test("GET conserva origen y búsqueda en enlaces de etapa y muestra vendedor solo con alcance global", () => {
  const data = { ...result, filters: { ...filters, sellerId: owner, source: "quote", query: "Norte & Sur", stage: "ganado" } };
  const html = renderBoard(data);
  assert.match(html, /<form[^>]*action="\/sales-engine\/pipeline"[^>]*method="get"/);
  for (const field of ["from", "to", "sellerId", "source", "stage", "query"]) {
    assert.match(html, new RegExp(`name="${field}"`));
  }
  const link = hrefs(html).find((url) => url.searchParams.get("stage") === "presupuestado");
  assert.deepEqual(Object.fromEntries(link.searchParams), { ...data.filters, stage: "presupuestado" });
  assert.doesNotMatch(renderBoard({ ...data, canFilterBySeller: false, sellers: [], filters }), /name="sellerId"/);
});

test("el detalle móvil apila tarjetas y el selector ofrece todas las etapas aunque estén vacías", () => {
  const html = renderBoard(result);
  assert.match(html, /<select[^>]*name="stage"/);
  for (const stage of ["sin_contactar", "conversacion", "presupuestado", "por_definir", "ganado", "perdido"]) {
    assert.match(html, new RegExp(`<option[^>]*value="${stage}"`));
  }
  assert.match(html, /class="[^"]*grid-cols-2[^"]*"/);
  assert.match(html, /<article/);
  assert.doesNotMatch(html, /<table|(?:^|\s)min-w-(?!0\b)|overflow-x-auto/);
  const empty = renderBoard({ ...result, opportunities: [], filters: { ...filters, stage: "sin_contactar" } });
  assert.match(empty, /Al día/);
  assert.match(empty, /No hay oportunidades/);
});

test("las tarjetas muestran hechos comerciales y acciones según documento y permisos", () => {
  const html = renderBoard(result);
  for (const label of ["Ana Ruiz", "Sin monto cotizado", "$ 125,50", "10 días", "Antigüedad aproximada", "Próximo contacto", "Atrasado", "1 documento relacionado", "P-104"]) {
    assert.ok(html.includes(label), label);
  }
  const links = hrefs(html).map((url) => url.pathname + url.search);
  for (const href of [
    signal.href, quote.href, `/crm/clientes/${accountId}`, `/crm/leads?lead=${leadId}`, `/quotes/new?leadId=${leadId}`,
  ]) assert.ok(links.includes(href), href);
  assert.match(html, /Reprogramar/);
  assert.equal((html.match(/aria-haspopup="dialog"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /<dialog/);
  assert.match(html, /Cerr(ar|á) como perdido/);
  assert.doesNotMatch(html, /Marcar ganado/);
  const readOnly = renderBoard({ ...result, manageableLeadIds: [] }, undefined, {});
  assert.doesNotMatch(readOnly, /Cerrar como perdido|Presupuestar|Ficha 360|crm\/leads\?lead=/);
  assert.match(readOnly, /Abrir presupuesto/);
});

const blocked = "10000000-0000-4000-8000-000000000004";
const secondLeadId = "10000000-0000-4000-8000-000000000005";
const secondCustomerId = "10000000-0000-4000-8000-000000000006";
const prospectA = { source: "lead", accountName: "Estación Norte", phone: "1123456789" };
const prospectB = { ...prospectA, phone: "1134567890" };
const authorizedProspects = new Map([[leadId, prospectA], [secondLeadId, prospectB]]);
const customer = {
  id: accountId, name: "Lavadero Centro", legalName: "Lavadero Centro", taxId: "", fiscalCondition: "",
  phone: "", address: "", priceList: "", receiptType: "A", seller: "", assignedSellerId: "", originSellerId: "",
  paymentTermDays: null,
};

function quotePrefill() {
  const load = loader({
    "@/components/module-page": { ModulePage() {} },
    "@/lib/auth": { requireStaffSession: async () => ({ companyId: 1, userId: owner }) },
    "@/lib/page-auth": { requirePagePermission: async () => {} },
    "@/lib/route-auth": { sessionCanUseCrm: async () => true },
    "@/lib/customer-access": { filterCustomerAccess: async (_session, clients) => clients.filter(({ id }) => id !== blocked) },
    "@/lib/imports": { listVendors: async () => [] },
    "@/lib/orders": {
      getQuoteFormData: async () => ({
        clients: [customer, { ...customer, id: secondCustomerId, receiptType: "Factura B" }, { ...customer, id: blocked }],
        priceLists: [],
        products: [],
      }),
    },
    "@/lib/segment-guide": {},
    "@/lib/segment-guide-domain": {},
    "@/lib/sales-pipeline": {
      getSalesPipelineDocument: async (_session, source, id) =>
        source === "lead" ? authorizedProspects.get(id) ?? null : null,
    },
    "@/app/quotes/actions": {},
    "@/app/quotes/quote-entry-form": { QuoteEntryForm() {} },
  });
  const { default: page } = load("@/app/quotes/new/page");
  async function prefill(params) {
    const element = await page({ searchParams: Promise.resolve(params) });
    const children = element.props.children.props.children;
    return children.at(-1).props.children.props.children.at(-1);
  }
  return { load, prefill };
}

function inputValue(html, name) {
  return html.match(new RegExp(`<input(?=[^>]*\\bname="${name}")[^>]*\\bvalue="([^"]*)"[^>]*>`))?.[1];
}

test("el presupuestador precarga Factura A o B para clientes autorizados", async () => {
  const { prefill } = quotePrefill();
  for (const [customerId, expectedDocument] of [[accountId, "factura_a"], [secondCustomerId, "factura_b"]]) {
    const element = await prefill({ customerId });
    const html = renderToStaticMarkup(element);
    assert.equal(element.props.initialValues?.customerId, customerId);
    assert.equal(inputValue(html, "desiredDocument"), expectedDocument);
    assert.match(html, new RegExp(`<option value="${expectedDocument}" selected="">Factura [AB] · IVA 21%`));
  }
  assert.equal((await prefill({ customerId: blocked })).props.initialValues, undefined);
});

test("el teléfono precargado vincula la cotización al prospecto homónimo seleccionado", async () => {
  const { load, prefill } = quotePrefill();
  const { buildSalesPipeline } = load("@/lib/sales-pipeline-domain");
  const other = await prefill({ leadId });
  assert.equal(inputValue(renderToStaticMarkup(other), "customerPhone"), "1123456789");
  const selected = renderToStaticMarkup(await prefill({ leadId: secondLeadId }));
  assert.equal(inputValue(selected, "customerName"), "Estación Norte");
  const submittedPhone = inputValue(selected, "customerPhone");
  assert.equal(submittedPhone, "1134567890");
  const prospects = [
    { ...signal, phone: "1123456789" },
    { ...signal, id: `lead:${secondLeadId}`, documentId: secondLeadId, phone: "1134567890" },
  ];
  const submittedQuote = {
    ...quote, clientId: null, accountName: "Estación Norte", phone: submittedPhone,
    quoteExpiresOn: "2026-12-29",
  };
  const pipeline = buildSalesPipeline([...prospects, submittedQuote], { ...filters, today: "2026-12-13" });
  assert.equal(pipeline.metrics.openCount, 2);
  assert.deepEqual(pipeline.opportunities.find(({ quoteId: id }) => id === quoteId)?.related.map(({ documentId }) => documentId), [secondLeadId]);
  assert.equal((await prefill({ leadId: blocked })).props.initialValues, undefined);
});

test("la etapa seleccionada muestra cantidad e importe en móvil, aun vacía", () => {
  for (const [stage, opportunities, count, amount] of [
    ["presupuestado", [activeQuote], "1 oportunidad", "$ 125,50"],
    ["sin_contactar", [], "0 oportunidades", "$ 0,00"],
  ]) {
    const html = renderBoard({ ...result, opportunities, filters: { ...filters, stage } });
    const heading = html.split('id="pipeline-detail-title"')[1].split("</header>")[0];
    assert.ok(heading.includes(count) && heading.includes(amount), heading);
  }
});

test("mil oportunidades usan páginas acotadas sin diálogos por tarjeta y conservan enlaces y totales", () => {
  const opportunities = Array.from({ length: 1000 }, (_, index) => ({
    ...activeQuote, key: `quote-${index}`, accountName: `Negocio ${index}`, related: [],
  }));
  const selected = { ...filters, query: "Negocio", sellerId: owner, source: "quote", stage: "presupuestado" };
  const data = { ...result, filters: selected, opportunities, stageTotals: { presupuestado: { count: 1000, amount: 125500 } },
    metrics: { ...result.metrics, openCount: 1000, openAmount: 125500 } };
  const html = renderBoard(data);
  assert.equal((html.match(/<dialog/g) ?? []).length, 0);
  assert.equal((html.match(/<article/g) ?? []).length, 25);
  assert.ok(Buffer.byteLength(html) < 250000);
  assert.ok(html.includes("1.000 oportunidades") && html.includes("$ 125.500,00"));
  const next = hrefs(html).find((url) => url.searchParams.get("page") === "2");
  assert.deepEqual(Object.fromEntries(next.searchParams), { ...selected, page: "2" });
  const last = renderBoard(data, undefined, permissions, "999");
  assert.ok(last.includes("Negocio 999") && !last.includes("Negocio 0<"));
  assert.ok(hrefs(last).some((url) => url.searchParams.get("page") === "39"));
  const resolved = renderBoard({ ...data, filters, conversionDetails: { quote: opportunities, lead: [] } }, "quote-conversion");
  assert.ok(resolved.includes("1.000 documentos resueltos"));
  assert.equal((resolved.match(/<article/g) ?? []).length, 25);
  assert.ok(hrefs(resolved).some((url) => url.searchParams.get("page") === "2" && url.searchParams.get("detail") === "quote-conversion"));
});

test("el diálogo bajo demanda muestra solo los campos de la operación seleccionada", () => {
  const load = loader({ "./actions": {}, "../actions": {}, "next/navigation": { useRouter: () => ({}) } });
  const { SalesPipelineActionDialog } = load("@/app/sales-engine/pipeline/sales-pipeline-action-dialog");
  const render = (operation, source) => renderToStaticMarkup(createElement(SalesPipelineActionDialog, {
    operation, source, documentId: source === "lead" ? leadId : quoteId, accountName: "Estación Norte",
  }));
  const loss = render("lose", "quote");
  assert.match(loss, /<dialog/);
  assert.match(loss, /Estación Norte/);
  assert.match(loss, /pasará a Rechazado/);
  assert.match(loss, /name="reason"[^>]*required/);
  assert.doesNotMatch(loss, /name="nextFollowupOn"/);
  assert.match(render("lose", "lead"), /pasará a Descartado/);
  const reschedule = render("reschedule", "quote");
  assert.match(reschedule, /name="nextFollowupOn"/);
  assert.doesNotMatch(reschedule, /name="reason"/);
});
