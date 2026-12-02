import assert from "node:assert/strict";
import test from "node:test";

const moduleUrl = new URL("./import-prospect-sources.mjs", import.meta.url);

test("import source dedupe merges equivalent phones and preserves source keys", async () => {
  const { dedupeProspectRows } = await import(moduleUrl);
  const rows = dedupeProspectRows([
    { sourceKey: "chat:1", name: "Shell Manzi", phone: "+54 9 3514 08-6323", email: "", address: "", locality: "", segment: "", notes: "", source: "WhatsApp" },
    { sourceKey: "chat:2", name: "Shell Grupo Manzi", phone: "0351 408 6323", email: "", address: "", locality: "", segment: "", notes: "", source: "WhatsApp" },
  ]);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].sourceKeys.sort(), ["chat:1", "chat:2"]);
  assert.equal(rows[0].phone, "5493514086323");
});

test("import source dedupe keeps same-name branches with different addresses", async () => {
  const { dedupeProspectRows } = await import(moduleUrl);
  const rows = dedupeProspectRows([
    { sourceKey: "excel:1", name: "Pizzería Popular", phone: "", email: "", address: "Colón 10", locality: "Córdoba", segment: "Restaurante", notes: "", source: "Excel" },
    { sourceKey: "excel:2", name: "Pizzeria Popular", phone: "", email: "", address: "Núñez 20", locality: "Córdoba", segment: "Restaurante", notes: "", source: "Excel" },
  ]);
  assert.equal(rows.length, 2);
});

test("import source dedupe merges by email and counts rows without contact", async () => {
  const { dedupeProspectRows, summarizeProspectRows } = await import(moduleUrl);
  const rows = dedupeProspectRows([
    { sourceKey: "excel:1", name: "Salón A", phone: "", email: "VENTAS@SALON.COM ", address: "", locality: "", segment: "Salón", notes: "", source: "Excel" },
    { sourceKey: "excel:2", name: "Salon A Eventos", phone: "", email: "ventas@salon.com", address: "", locality: "", segment: "Salón", notes: "", source: "Excel" },
    { sourceKey: "excel:3", name: "Carnicería", phone: "", email: "", address: "Ruta 1", locality: "Mendiolaza", segment: "Carnicería", notes: "", source: "Excel" },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(summarizeProspectRows(rows).withoutContact, 1);
});
