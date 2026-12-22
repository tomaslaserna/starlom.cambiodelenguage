import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

function loadDomain(name, dependencies = {}) {
  const source = readFileSync(new URL(`../src/lib/${name}.ts`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const compiledModule = { exports: {} };
  const require = (specifier) => {
    assert.ok(Object.hasOwn(dependencies, specifier), `Unexpected dependency: ${specifier}`);
    return dependencies[specifier];
  };
  Function("require", "module", "exports", compiled)(require, compiledModule, compiledModule.exports);
  return compiledModule.exports;
}

const { buildSalesPipeline, normalizeOpportunityIdentity, pipelineConversion } = loadDomain("sales-pipeline-domain", {
  "./prospect-base-domain": loadDomain("prospect-base-domain"),
  "./crm-missions": loadDomain("crm-missions"),
});

const period = { from: "2026-12-01", to: "2026-12-31", today: "2026-12-22" };

function signal(documentId, fields = {}) {
  return {
    id: `signal-${documentId}`,
    source: "lead",
    documentId,
    documentNumber: null,
    clientId: null,
    convertedClientId: null,
    relatedQuoteId: null,
    accountName: "",
    phone: "",
    email: "",
    leadStage: "nuevo",
    quoteStatus: null,
    quoteExpiresOn: null,
    amount: null,
    createdAt: "2026-11-20T12:00:00Z",
    stageChangedAt: "2026-12-10T12:00:00Z",
    closedAt: null,
    nextFollowupOn: null,
    clientOwnerId: null,
    clientOwnerName: null,
    leadSellerId: null,
    leadSellerName: null,
    documentSellerId: null,
    documentSellerName: null,
    href: `/documents/${documentId}`,
    reliableStageDate: true,
    ...fields,
  };
}

function quote(documentId, fields = {}) {
  return signal(documentId, {
    source: "quote",
    leadStage: null,
    quoteStatus: "pendiente",
    ...fields,
  });
}

test("normalizes the strongest available account identity", () => {
  const fields = {
    clientId: "customer-1",
    phone: " +54 (9) 11-1234-5678 ",
    email: " Contacto@Tienda.COM ",
    accountName: "  Almacén   del Sur ",
  };

  assert.equal(normalizeOpportunityIdentity(signal("a", fields)), "client:customer-1");
  delete fields.clientId;
  assert.equal(normalizeOpportunityIdentity(signal("a", fields)), "phone:5491112345678");
  delete fields.phone;
  assert.equal(normalizeOpportunityIdentity(signal("a", fields)), "email:contacto@tienda.com");
  delete fields.email;
  assert.equal(normalizeOpportunityIdentity(signal("a", fields)), "name:almacen del sur");
  delete fields.accountName;
  assert.equal(normalizeOpportunityIdentity(signal("a", fields)), "document:lead:a");
});

test("the newest pending quote represents its account and contributes the only open amount", () => {
  const lead = signal("lead", { phone: "+54 (9) 11-1234-5678", createdAt: "2026-12-20" });
  const older = quote("older-quote", { phone: "5491112345678", amount: 100, createdAt: "2026-11-21" });
  const newer = quote("newer-quote", { phone: "5491112345678", amount: 240, createdAt: "2026-11-22" });
  const unquoted = signal("unquoted", { amount: 500 });

  const { opportunities, metrics } = buildSalesPipeline([newer, lead, unquoted, older], period);
  const opportunity = opportunities.find(({ primary }) => primary === newer);

  assert.ok(opportunity);
  assert.equal(opportunities.length, 2);
  assert.deepEqual(opportunity.related.map(({ documentId }) => documentId).sort(), ["lead", "older-quote"]);
  assert.equal(opportunity.leadId, "lead");
  assert.equal(opportunity.quoteId, "newer-quote");
  assert.equal(opportunity.value, 240);
  assert.equal(opportunities.find(({ primary }) => primary === unquoted).value, null);
  assert.equal(metrics.openCount, 2);
  assert.equal(metrics.openAmount, 240);
});

test("derives the stage of active unquoted leads", () => {
  const { opportunities } = buildSalesPipeline([
    signal("nuevo"),
    signal("contactado", { leadStage: "contactado" }),
    signal("interesado", { leadStage: "interesado" }),
  ], period);

  assert.deepEqual(Object.fromEntries(opportunities.map(({ primary, stage }) => [primary.documentId, stage])), {
    nuevo: "sin_contactar",
    contactado: "conversacion",
    interesado: "conversacion",
  });
});

test("classifies quotes by expiration and flags overdue commercial follow-ups separately", () => {
  const expiring = quote("vencido", { quoteExpiresOn: "2026-12-21", nextFollowupOn: "2026-12-26" });
  const { opportunities } = buildSalesPipeline([
    quote("vigente", { quoteExpiresOn: "2026-12-26", nextFollowupOn: "2026-12-21" }),
    quote("tres-dias", { quoteExpiresOn: "2026-12-25", nextFollowupOn: "2026-12-25" }),
    quote("hoy", { quoteExpiresOn: "2026-12-22", nextFollowupOn: "2026-12-22" }),
    expiring,
  ], period);

  assert.deepEqual(Object.fromEntries(opportunities.map(({ primary, stage, overdue }) => [primary.documentId, [stage, overdue]])), {
    vigente: ["presupuestado", true],
    "tres-dias": ["por_definir", false],
    hoy: ["por_definir", false],
    vencido: ["por_definir", false],
  });
  const [rescheduled] = buildSalesPipeline([{ ...expiring, nextFollowupOn: "2026-12-20" }], period).opportunities;
  assert.equal(rescheduled.stage, "por_definir");
  assert.equal(rescheduled.overdue, true);
});

test("an accepted quote dominates the equivalent converted lead within the closing period", () => {
  const accepted = quote("accepted", {
    clientId: "customer-1",
    quoteStatus: "aceptada",
    amount: 300,
    closedAt: "2026-12-05",
  });
  const converted = signal("converted", {
    convertedClientId: "customer-1",
    leadStage: "convertido",
    closedAt: "2026-12-06",
  });
  const { opportunities, metrics } = buildSalesPipeline([converted, accepted], period);

  assert.equal(metrics.wonCount, 1);
  assert.equal(metrics.wonAmount, 300);
  assert.equal(metrics.quoteConversion, 1);
  assert.equal(metrics.leadConversion, 1);
  assert.equal(opportunities[0].stage, "ganado");
  assert.equal(opportunities[0].primary, accepted);
  assert.deepEqual(opportunities[0].related, [converted]);
  assert.equal(opportunities[0].customerId, "customer-1");
});

test("linked sale value replaces its accepted quote and independent documents still close", () => {
  const accepted = quote("accepted", { clientId: "customer-1", quoteStatus: "aceptada", amount: 300, closedAt: "2026-12-05" });
  const independentQuote = quote("another-quote", { ...accepted, id: "another-quote", documentId: "another-quote", amount: 200 });
  const sale = signal("sale", {
    source: "sale",
    clientId: "customer-1",
    relatedQuoteId: "accepted",
    amount: 350,
    closedAt: "2026-12-06",
  });
  const independentSale = signal("another-sale", { ...sale, id: "another-sale", documentId: "another-sale", relatedQuoteId: null, amount: 100 });
  const { opportunities, metrics } = buildSalesPipeline([accepted, independentQuote, sale, independentSale, sale], period);

  assert.equal(metrics.wonCount, 3);
  assert.equal(metrics.wonAmount, 650);
  const opportunity = opportunities.find(({ primary }) => primary === sale);
  assert.ok(opportunity);
  assert.equal(opportunity.quoteId, "accepted");
  assert.deepEqual(opportunity.related, [accepted]);
  assert.equal(new Set(opportunities.map(({ key }) => key)).size, 3);
});

test("filters closed outcomes and conversion denominators by inclusive resolution dates", () => {
  const { opportunities, metrics } = buildSalesPipeline([
    quote("rejected", { quoteStatus: "rechazada", amount: 125, closedAt: "2026-12-01T01:00:00Z" }),
    quote("old-rejected", { quoteStatus: "rechazada", amount: 500, closedAt: "2026-11-30" }),
    quote("pending", { amount: 800 }),
    quote("accepted", { quoteStatus: "aceptada", amount: 500, closedAt: "2026-12-20" }),
    signal("discarded", { leadStage: "descartado", closedAt: "2026-12-31T23:50:00Z" }),
    signal("future-discarded", { leadStage: "descartado", closedAt: "2027-01-01" }),
    signal("converted", { leadStage: "convertido", closedAt: "2026-12-14" }),
    signal("reliable-close", { leadStage: "convertido", stageChangedAt: "2026-12-15" }),
    signal("unknown-close", { leadStage: "convertido", reliableStageDate: false }),
  ], period);

  assert.deepEqual(opportunities.filter(({ stage }) => stage === "perdido").map(({ primary }) => primary.documentId).sort(), [
    "discarded", "rejected",
  ]);
  assert.deepEqual(metrics, {
    openCount: 1,
    openAmount: 800,
    wonCount: 3,
    wonAmount: 500,
    lostCount: 2,
    lostAmount: 125,
    quoteConversion: 1 / 2,
    leadConversion: 2 / 3,
  });
});

test("uses account owner first, then linked lead seller, then quote seller", () => {
  const assignedLead = signal("lead-with-seller", { accountName: "Cuenta 1", leadSellerId: "lead", leadSellerName: "Vendedora lead" });
  const assignedQuote = quote("quote-with-seller", { accountName: "Cuenta 1", documentSellerId: "document", documentSellerName: "Vendedor presupuesto" });
  const ownedQuote = { ...assignedQuote, clientOwnerId: "owner", clientOwnerName: "Dueño cliente" };
  const responsibleFor = (signals) => {
    const [{ responsibleId, responsibleName }] = buildSalesPipeline(signals, period).opportunities;
    return [responsibleId, responsibleName];
  };

  assert.deepEqual(responsibleFor([assignedLead, ownedQuote]), ["owner", "Dueño cliente"]);
  assert.deepEqual(responsibleFor([assignedLead, assignedQuote]), ["lead", "Vendedora lead"]);
  assert.deepEqual(responsibleFor([assignedQuote]), ["document", "Vendedor presupuesto"]);
});

test("retains incomplete documents with approximate age from creation when available", () => {
  const incomplete = signal("incomplete", { stageChangedAt: null, reliableStageDate: false });
  const undated = quote("undated", { createdAt: "", stageChangedAt: null, reliableStageDate: false });
  const { opportunities } = buildSalesPipeline([incomplete, undated], period);
  const lead = opportunities.find(({ primary }) => primary === incomplete);
  const budget = opportunities.find(({ primary }) => primary === undated);

  assert.equal(lead.key, "document:lead:incomplete");
  assert.equal(lead.ageDays, 32);
  assert.equal(lead.approximateAge, true);
  assert.equal(budget.ageDays, null);
  assert.equal(budget.approximateAge, true);
});

test("conversion omits unresolved signals and distinguishes no base from zero percent", () => {
  assert.equal(pipelineConversion(0, 0), null);
  assert.equal(pipelineConversion(0, 3), 0);
  assert.equal(pipelineConversion(2, 3), 0.4);

  const { metrics } = buildSalesPipeline([signal("unresolved-lead"), quote("pending-quote")], period);
  assert.equal(metrics.quoteConversion, null);
  assert.equal(metrics.leadConversion, null);
});

test("a linked sale supplies customer identity when the accepted quote lacks it", () => {
  const accepted = quote("accepted", { quoteStatus: "aceptada", amount: 300, closedAt: "2026-12-05" });
  const sale = signal("sale", {
    source: "sale",
    clientId: "customer-1",
    relatedQuoteId: "accepted",
    amount: 350,
    closedAt: "2026-12-06",
  });
  const converted = signal("converted", {
    convertedClientId: "customer-1",
    leadStage: "convertido",
    closedAt: "2026-12-06",
  });
  const { opportunities, metrics } = buildSalesPipeline([converted, sale, accepted], period);

  assert.equal(metrics.wonCount, 1);
  assert.deepEqual(opportunities[0].related, [accepted, converted]);
});

test("joins an unambiguous contact alias to its client account and keeps the lead seller", () => {
  const lead = signal("lead-alias", {
    phone: "+54 9 11 1234 5678",
    email: "compras@example.com",
    leadSellerId: "lead-seller",
    leadSellerName: "Vendedora lead",
  });
  const intermediary = quote("quote-alias", {
    email: " COMPRAS@example.com ",
    amount: 50,
  });
  const primary = quote("quote-with-client", {
    clientId: "customer",
    phone: "5491112345678",
    documentSellerId: "quote-seller",
    amount: 150,
    createdAt: "2026-11-21",
  });
  const { opportunities, metrics } = buildSalesPipeline([lead, intermediary, primary], period);

  assert.equal(metrics.openCount, 1);
  assert.equal(metrics.openAmount, 150);
  const [opportunity] = opportunities;
  assert.equal(opportunity.key, "client:customer");
  assert.equal(opportunity.primary, primary);
  assert.equal(opportunity.responsibleId, "lead-seller");
  assert.deepEqual(new Set(opportunity.related), new Set([lead, intermediary]));
});

test("keeps explicit client accounts apart when they share contact aliases", () => {
  const phone = "5491112345678";
  const email = "compras@example.com";
  const lead = signal("lead-alias", { phone, email });
  const first = quote("first", { clientId: "first-client", phone, email, amount: 150 });
  const second = quote("second", { clientId: "second-client", phone, email, amount: 250 });
  const { opportunities, metrics } = buildSalesPipeline([first, lead, second], period);

  assert.equal(metrics.openCount, 3);
  assert.equal(metrics.openAmount, 400);
  assert.equal(opportunities.find(({ primary }) => primary === lead).customerId, null);
  assert.deepEqual(new Set(opportunities.map(({ key }) => key)), new Set([
    "client:first-client", "client:second-client", "phone:5491112345678",
  ]));
});

test("normalizes equivalent Argentine local and international phones", () => {
  const local = signal("local", { phone: "11 1234 5678" });
  const international = quote("international", { phone: "+54 9 11 1234 5678" });

  assert.equal(normalizeOpportunityIdentity(local), "phone:5491112345678");
  assert.equal(normalizeOpportunityIdentity(international), "phone:5491112345678");
  assert.equal(buildSalesPipeline([local, international], period).metrics.openCount, 1);
});

function crossPeriodSignals() {
  const accepted = quote("december-quote", {
    clientId: "customer",
    quoteStatus: "aceptada",
    amount: 500,
    closedAt: "2026-12-31",
  });
  const sale = signal("january-sale", {
    source: "sale",
    clientId: "customer",
    relatedQuoteId: accepted.documentId,
    amount: 625,
    closedAt: "2027-01-01",
  });
  return { accepted, sale };
}

test("counts quote conversion in the acceptance month with the pipeline win attributed to the sale month", () => {
  const { accepted, sale } = crossPeriodSignals();
  const converted = signal("converted-lead", {
    leadStage: "convertido",
    convertedClientId: "customer",
    closedAt: "2026-12-31",
  });
  const { opportunities, metrics } = buildSalesPipeline([accepted, sale, converted], period);

  assert.equal(metrics.quoteConversion, 1);
  assert.equal(metrics.leadConversion, 1);
  assert.equal(metrics.wonCount, 0);
  assert.equal(metrics.wonAmount, 0);
  assert.deepEqual(opportunities, []);
});

test("shows the linked sale and quote as one win in the later sale month", () => {
  const { accepted, sale } = crossPeriodSignals();
  const { opportunities, metrics } = buildSalesPipeline([accepted, sale], {
    from: "2027-01-01",
    to: "2027-01-31",
    today: "2027-01-05",
  });

  assert.equal(metrics.quoteConversion, null);
  assert.equal(metrics.wonCount, 1);
  assert.equal(metrics.wonAmount, 625);
  assert.equal(opportunities[0].primary, sale);
  assert.equal(opportunities[0].ageDays, 4);
  assert.deepEqual(opportunities[0].related, [accepted]);
});

test("uses a reliable stage change as the linked sale close when closedAt is absent", () => {
  const accepted = quote("accepted-with-sale", {
    quoteStatus: "aceptada",
    amount: 300,
    closedAt: "2026-12-05",
  });
  const sale = signal("sale-without-close", {
    source: "sale",
    relatedQuoteId: accepted.documentId,
    amount: 350,
    closedAt: null,
    stageChangedAt: "2026-12-06",
    reliableStageDate: true,
  });
  const { opportunities, metrics } = buildSalesPipeline([accepted, sale], period);

  assert.equal(metrics.wonCount, 1);
  assert.equal(metrics.wonAmount, 350);
  assert.equal(metrics.quoteConversion, 1);
  assert.equal(opportunities[0].primary, sale);
  assert.deepEqual(opportunities[0].related, [accepted]);

  const undated = buildSalesPipeline([accepted, { ...sale, reliableStageDate: false }], period);
  assert.equal(undated.metrics.wonCount, 0);
  assert.equal(undated.metrics.quoteConversion, 1);
});

test("does not merge different phones through a shared email or name", () => {
  const common = { email: "compras@example.com", accountName: "Almacén" };
  const first = quote("first-phone", { ...common, phone: "11 1234 5678", amount: 125 });
  const second = quote("second-phone", { ...common, phone: "11 8765 4321", amount: 275 });

  for (const email of [common.email, ""]) {
    const { opportunities, metrics } = buildSalesPipeline([{ ...first, email }, { ...second, email }], period);
    assert.equal(metrics.openCount, 2);
    assert.equal(metrics.openAmount, 400);
    assert.deepEqual(new Set(opportunities.map(({ key }) => key)), new Set([
      "phone:5491112345678", "phone:5491187654321",
    ]));
  }
});

test("a weaker name can join an unambiguous compatible group", () => {
  const lead = signal("name-only", { accountName: "Almacén  Norte" });
  const pending = quote("quote-with-contact", {
    accountName: "ALMACEN NORTE",
    email: "compras@example.com",
    amount: 250,
  });
  const { opportunities, metrics } = buildSalesPipeline([lead, pending], period);

  assert.equal(metrics.openCount, 1);
  assert.equal(metrics.openAmount, 250);
  assert.equal(opportunities[0].key, "email:compras@example.com");
  assert.deepEqual(opportunities[0].related, [lead]);
});

test("uses email to resolve a shared phone without merging distinct clients", () => {
  const phone = "11 1234 5678";
  const first = quote("first-client", { clientId: "first", phone, email: "first@example.com", amount: 100 });
  const second = quote("second-client", { clientId: "second", phone, email: "second@example.com", amount: 200 });
  const lead = signal("shared-phone", { phone, email: "first@example.com", leadSellerId: "seller" });
  const { opportunities, metrics } = buildSalesPipeline([first, second, lead], period);

  assert.equal(metrics.openCount, 2);
  assert.deepEqual(opportunities.find(({ key }) => key === "client:first").related, [lead]);
  assert.deepEqual(opportunities.find(({ key }) => key === "client:second").related, []);
});

test("ignores a conflicting email match when a compatible client is unique", () => {
  const sharedPhone = "11 1234 5678";
  const sharedEmail = "x@example.com";
  const first = quote("first-client", {
    clientId: "first",
    phone: sharedPhone,
    email: sharedEmail,
    amount: 100,
  });
  const second = quote("second-client", {
    clientId: "second",
    phone: sharedPhone,
    email: "y@example.com",
    amount: 200,
  });
  const unrelated = quote("unrelated", { phone: "11 8765 4321", email: sharedEmail, amount: 300 });
  const newest = quote("newest-unowned", {
    phone: sharedPhone,
    email: sharedEmail,
    amount: 400,
    createdAt: "2026-11-21T12:00:00Z",
  });
  const { opportunities, metrics } = buildSalesPipeline([first, second, unrelated, newest], period);

  assert.equal(metrics.openCount, 3);
  assert.equal(metrics.openAmount, 900);
  const firstAccount = opportunities.find(({ key }) => key === "client:first");
  assert.equal(firstAccount.primary, newest);
  assert.deepEqual(firstAccount.related, [first]);
  assert.equal(opportunities.find(({ key }) => key === "client:second").primary, second);
  assert.equal(opportunities.find(({ key }) => key === "phone:5491187654321").primary, unrelated);
});

test("consolidates a converted lead with a direct sale in the period without swallowing other sales", () => {
  const converted = signal("converted", { convertedClientId: "customer", leadStage: "convertido", closedAt: "2026-12-20" });
  const sale = signal("sale", { source: "sale", clientId: "customer", amount: 321, closedAt: "2026-12-20" });
  const other = { ...sale, documentId: "independent", amount: 20, closedAt: "2026-12-04" };
  for (const sales of [[sale], [other, sale]]) {
    const result = buildSalesPipeline([converted, ...sales], period);
    assert.equal(result.metrics.wonCount, sales.length);
    assert.equal(result.metrics.wonAmount, sales.reduce((sum, item) => sum + item.amount, 0));
    assert.deepEqual(result.opportunities.find(({ primary }) => primary === sale).related, [converted]);
    assert.equal(result.metrics.leadConversion, 1);
    assert.deepEqual(result.conversionDetails.lead.map(({ primary }) => primary), [converted]);
  }
  for (const excluded of [{ ...sale, closedAt: "2027-01-01" }, { ...sale, clientId: "other" }]) {
    assert.ok(buildSalesPipeline([converted, excluded], period).opportunities.some(({ primary }) => primary === converted));
  }
  const accepted = quote("accepted", { clientId: "customer", quoteStatus: "aceptada", closedAt: "2026-12-15" });
  const linked = { ...other, relatedQuoteId: accepted.documentId };
  const result = buildSalesPipeline([converted, linked, accepted, sale], period);
  assert.equal(result.metrics.wonCount, 2);
  assert.deepEqual(result.opportunities.find(({ primary }) => primary === linked).related, [accepted, converted]);
});

test("a rejected prospect quote uses unambiguous authorized lead evidence without closing the lead", () => {
  const lead = signal("assigned", { phone: "1123456789", accountName: "Norte", leadSellerId: "assigned" });
  const rejected = quote("rejected", { accountName: "Norte", documentSellerId: "creator", quoteStatus: "rechazada", closedAt: "2026-12-01" });
  const loss = (...signals) => buildSalesPipeline(signals, period).opportunities.find(({ stage }) => stage === "perdido");
  assert.equal(loss(lead, rejected).responsibleId, "assigned");
  assert.deepEqual(loss(lead, rejected).related, []);
  assert.equal(loss(lead, { ...rejected, clientId: "customer", clientOwnerId: "owner" }).responsibleId, "owner");
  const other = signal("other", { accountName: "Norte", phone: "1198765432", leadSellerId: "other" });
  assert.equal(loss(lead, other, rejected).responsibleId, "creator");
  assert.equal(loss(lead, { ...rejected, phone: other.phone }).responsibleId, "creator");
});

test("archive eligibility precedes open account selection and preserves resumed future follow-ups", () => {
  const active = signal("lead", { phone: "1123456789" });
  const archive = quote("archive", { phone: active.phone, quoteExpiresOn: "2026-09-10", amount: 1000 });
  const current = quote("current", { quoteExpiresOn: "2026-10-15", amount: 50 });
  const result = buildSalesPipeline([active, archive, current], period);
  assert.equal(result.metrics.openAmount, 50);
  assert.deepEqual(result.opportunities.find(({ primary }) => primary === active).related, []);
  const resumed = { ...archive, nextFollowupOn: "2027-01-08", resumedQuote: true };
  assert.equal(buildSalesPipeline([resumed, active], period).opportunities[0].primary, resumed);
});
