import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const webRoot = join(import.meta.dirname, "..");
const read = (relativePath) => readFileSync(join(webRoot, relativePath), "utf8");

test("authenticated home offers the install experience", () => {
  const home = read("src/app/page.tsx");
  assert.match(home, /import \{ PwaInstallCard \} from "@\/components\/pwa-install-card"/);
  assert.match(home, /<PwaInstallCard/);
});

test("mobile navigation uses existing business routes", () => {
  const navigation = read("src/lib/mobile-navigation.ts");
  for (const route of ["/customers", "/quotes", "/orders", "/prices", "/payments/accounts", "/calendar"]) {
    assert.match(navigation, new RegExp(route.replaceAll("/", "\\/")));
  }
});

test("critical create forms block duplicate submissions while pending", () => {
  const quoteForm = read("src/app/quotes/quote-entry-form.tsx");
  const orderForm = read("src/app/orders/order-entry-form.tsx");
  const customerForm = read("src/app/customers/new/customer-create-form.tsx");
  const paymentDialog = read("src/app/payments/register-payment-dialog.tsx");

  assert.match(quoteForm, /const \[state, formAction, pending\] = useActionState/);
  assert.match(quoteForm, /<fieldset[^>]*disabled=\{pending\}/);
  assert.match(orderForm, /const \[state, formAction, pending\] = useActionState/);
  assert.match(orderForm, /<fieldset[^>]*disabled=\{pending\}/);
  assert.match(customerForm, /disabled=\{submitting\}/);
  assert.match(paymentDialog, /disabled=\{invalid \|\| pending\}/);
});

test("install copy does not promise offline commercial operations", () => {
  const installCard = read("src/components/pwa-install-card.tsx").toLowerCase();
  assert.doesNotMatch(installCard, /sin conexi[oó]n|offline/);
});
