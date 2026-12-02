import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const modulePath = join(import.meta.dirname, "../src/lib/mobile-navigation.ts");

async function loadNavigation() {
  assert.equal(existsSync(modulePath), true, "src/lib/mobile-navigation.ts must exist");
  return import(pathToFileURL(modulePath).href);
}

const allPermissions = new Set([
  "clientes.ver",
  "clientes.crear",
  "presupuestos.ver",
  "presupuestos.crear",
  "pedidos.ver",
  "pedidos.crear",
  "productos.ver",
  "cobranzas.ver",
  "cobranzas.crear",
]);

test("authorized mobile users receive the requested operational destinations", async () => {
  const { buildMobileNavigation } = await loadNavigation();
  const result = buildMobileNavigation({ allowedPermissionKeys: allPermissions, role: "administrador" });

  assert.deepEqual(result.primary.map((item) => item.label), ["Inicio", "Clientes", "Presupuestos"]);
  assert.deepEqual(result.more.map((item) => item.label), ["Pedidos", "Listas de precios", "Cuentas corrientes", "Calendario"]);
  assert.deepEqual(result.quickActions.map((item) => item.label), ["Crear cliente", "Hacer presupuesto", "Cargar pedido", "Registrar pago"]);
});

test("collection routes and payment action disappear without collection permissions", async () => {
  const { buildMobileNavigation } = await loadNavigation();
  const allowedPermissionKeys = new Set([...allPermissions].filter((key) => !key.startsWith("cobranzas.")));
  const result = buildMobileNavigation({ allowedPermissionKeys, role: "vendedor" });

  assert.equal(result.more.some((item) => item.href === "/payments/accounts"), false);
  assert.equal(result.quickActions.some((item) => item.label === "Registrar pago"), false);
});

test("seller keeps central client quote and order actions when authorized", async () => {
  const { buildMobileNavigation } = await loadNavigation();
  const result = buildMobileNavigation({ allowedPermissionKeys: allPermissions, role: "vendedor" });

  assert.deepEqual(
    result.quickActions.slice(0, 3).map((item) => item.href),
    ["/customers/new", "/quotes/new", "/orders/new"],
  );
});

test("read-only user only receives destinations allowed by effective permissions", async () => {
  const { buildMobileNavigation } = await loadNavigation();
  const result = buildMobileNavigation({
    allowedPermissionKeys: new Set(["clientes.ver", "productos.ver"]),
    role: "operador",
  });

  assert.deepEqual(result.primary.map((item) => item.label), ["Inicio", "Clientes"]);
  assert.deepEqual(result.more.map((item) => item.label), ["Listas de precios", "Calendario"]);
  assert.deepEqual(result.quickActions, []);
});
