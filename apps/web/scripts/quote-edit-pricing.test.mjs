import assert from "node:assert/strict";
import test from "node:test";

import { quoteEditUnitPrice } from "../src/lib/order-pricing.ts";

test("un presupuesto conserva su precio congelado mientras no cambie la lista", () => {
  assert.equal(quoteEditUnitPrice({
    catalogUnitPrice: 1000,
    frozenUnitPrice: 750,
    isCatalogProduct: true,
    isEdit: true,
    priceListChanged: false,
  }), 750);
});

test("al cambiar la lista un producto de catalogo muestra el precio de la nueva lista", () => {
  assert.equal(quoteEditUnitPrice({
    catalogUnitPrice: 1000,
    frozenUnitPrice: 750,
    isCatalogProduct: true,
    isEdit: true,
    priceListChanged: true,
  }), 1000);
});

test("un articulo ocasional conserva su precio manual aunque cambie la lista", () => {
  assert.equal(quoteEditUnitPrice({
    catalogUnitPrice: 0,
    frozenUnitPrice: 123.45,
    isCatalogProduct: false,
    isEdit: true,
    priceListChanged: true,
  }), 123.45);
});
