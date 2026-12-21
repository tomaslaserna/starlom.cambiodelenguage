import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const portal = fs.readFileSync(
  new URL("../src/app/portal/portal-app.tsx", import.meta.url),
  "utf8",
);
const quotes = fs.readFileSync(
  new URL("../src/app/portal/portal-quotes.tsx", import.meta.url),
  "utf8",
);
const statement = fs.readFileSync(
  new URL("../src/app/portal/portal-account-statement.tsx", import.meta.url),
  "utf8",
);
const history = fs.readFileSync(
  new URL("../src/app/portal/portal-history-section.tsx", import.meta.url),
  "utf8",
);
const portalSections = [portal, quotes, statement, history].join("\n");

test("cada acceso del portal conserva un destino visible por sucursal", () => {
  for (const id of [
    "cuenta-corriente",
    "presupuestos",
    "pedidos",
    "facturas",
    "pagos",
    "pagar",
    "preferencias",
  ]) {
    assert.match(portal, new RegExp(`href=[{\"]?[\"\']?#${id}`));
    assert.match(portalSections, new RegExp(`id=[\"\']${id}[\"\']`));
  }
});

test("los PDFs autenticados reservan la pestaña durante el gesto del usuario", () => {
  for (const [source, start, end] of [
    [portal, "async function openDocument", "async function createCheckout"],
    [quotes, "async function openPdf", "async function decide"],
  ]) {
    const relevant = source.slice(source.indexOf(start), source.indexOf(end));
    const openPosition = relevant.indexOf('window.open("", "_blank")');
    const fetchPosition = relevant.indexOf("await fetch(");
    assert.notEqual(openPosition, -1, "debe reservar una pestaña antes de descargar");
    assert.ok(openPosition < fetchPosition, "la pestaña debe abrirse antes del await fetch");
    assert.match(relevant, /preview\.location\.href = url/);
    assert.match(relevant, /preview\?\.close\(\)/);
  }
});
