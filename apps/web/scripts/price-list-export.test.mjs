import assert from "node:assert/strict";
import { test } from "node:test";
import * as priceListExport from "../src/lib/price-list-export.ts";

const { netPriceLegend, normalizeGroupBy, normalizeStock } = priceListExport;

test("normalizeStock: con/todos, default todos", () => {
  assert.equal(normalizeStock("con"), "con");
  assert.equal(normalizeStock("todos"), "todos");
  assert.equal(normalizeStock(undefined), "todos");
});

test("normalizeGroupBy: categoria/proveedor, default categoria", () => {
  assert.equal(normalizeGroupBy("proveedor"), "proveedor");
  assert.equal(normalizeGroupBy("categoria"), "categoria");
  assert.equal(normalizeGroupBy(""), "categoria");
});

test("la leyenda fija precios netos sin IVA", () => {
  assert.match(netPriceLegend(), /precios netos/i);
  assert.match(netPriceLegend(), /sin IVA/i);
});

test("los rubros se limpian y deduplican sin perder tildes", () => {
  assert.equal(typeof priceListExport.normalizeCategories, "function");
  assert.deepEqual(
    priceListExport.normalizeCategories(["  Papelería ", "Librería", "Papelería", ""]),
    ["Papelería", "Librería"],
  );
  assert.deepEqual(priceListExport.normalizeCategories(["__all__", "Limpieza"]), []);
});

test("la exportación transporta cada rubro como un parámetro repetible", () => {
  assert.equal(typeof priceListExport.appendSelectedCategories, "function");
  const params = new URLSearchParams("list=2");
  priceListExport.appendSelectedCategories(params, ["Papelería", "Librería", "Papelería"]);
  assert.equal(params.toString(), "list=2&category=Papeler%C3%ADa&category=Librer%C3%ADa");
});

test("el selector combina y quita rubros sin afectar los demás", () => {
  assert.equal(typeof priceListExport.nextCategorySelection, "function");
  assert.deepEqual(priceListExport.nextCategorySelection([], "Papelería", true), ["Papelería"]);
  assert.deepEqual(
    priceListExport.nextCategorySelection(["Papelería"], "Librería", true),
    ["Papelería", "Librería"],
  );
  assert.deepEqual(
    priceListExport.nextCategorySelection(["Papelería", "Librería"], "Papelería", false),
    ["Librería"],
  );
});

test("el filtro de rubros es exacto, sin distinguir mayúsculas", () => {
  assert.equal(typeof priceListExport.matchesSelectedCategory, "function");
  assert.equal(priceListExport.matchesSelectedCategory("Librería", []), true);
  assert.equal(priceListExport.matchesSelectedCategory("Librería", ["librería"]), true);
  assert.equal(priceListExport.matchesSelectedCategory("Papelería", ["Librería"]), false);
  assert.equal(priceListExport.matchesSelectedCategory("Librería escolar", ["Librería"]), false);
});

test("el archivo identifica un rubro y conserva el nombre histórico para catálogo completo", () => {
  assert.equal(typeof priceListExport.priceListFilename, "function");
  assert.equal(priceListExport.priceListFilename("L1 - VOLUMEN", []), "lista_precios_L1_-_VOLUMEN.pdf");
  assert.equal(priceListExport.priceListFilename("L1 - VOLUMEN", ["Librería"]), "lista_precios_L1_-_VOLUMEN_Libreria.pdf");
  assert.equal(priceListExport.priceListFilename("L1 - VOLUMEN", ["Librería", "Papelería"]), "lista_precios_L1_-_VOLUMEN_seleccion.pdf");
});

test("el encabezado resume los rubros elegidos", () => {
  assert.equal(typeof priceListExport.categoryScopeLabel, "function");
  assert.equal(priceListExport.categoryScopeLabel([]), "Catálogo completo");
  assert.equal(priceListExport.categoryScopeLabel(["Librería", "Papelería"]), "Rubros: Librería, Papelería");
});

test("solo conserva rubros disponibles en la empresa", () => {
  assert.equal(typeof priceListExport.retainAvailableCategories, "function");
  assert.deepEqual(
    priceListExport.retainAvailableCategories(["librería", "Rubro ajeno"], ["Librería", "Papelería"]),
    ["Librería"],
  );
  assert.deepEqual(priceListExport.retainAvailableCategories(["Rubro ajeno"], ["Librería"]), []);
});
