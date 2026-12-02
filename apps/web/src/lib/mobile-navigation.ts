import type { AppIconName } from "@/components/ui/app-icon";

export type MobileDestination = {
  href: string;
  label: string;
  icon: AppIconName;
  activePrefixes: string[];
};

export type MobileAction = {
  href: string;
  label: string;
  description: string;
  icon: AppIconName;
  permissionKey?: string;
};

export type MobileNavigationModel = {
  primary: MobileDestination[];
  quickActions: MobileAction[];
  more: MobileDestination[];
};

export const mobileNavigationPermissions = [
  { resource: "clientes", action: "ver" },
  { resource: "clientes", action: "crear" },
  { resource: "presupuestos", action: "ver" },
  { resource: "presupuestos", action: "crear" },
  { resource: "pedidos", action: "ver" },
  { resource: "pedidos", action: "crear" },
  { resource: "productos", action: "ver" },
  { resource: "cobranzas", action: "ver" },
  { resource: "cobranzas", action: "crear" },
] as const;

function destination(
  href: string,
  label: string,
  icon: AppIconName,
  activePrefixes = [href],
): MobileDestination {
  return { href, label, icon, activePrefixes };
}

export function buildMobileNavigation(input: {
  allowedPermissionKeys: ReadonlySet<string>;
  role: string;
}): MobileNavigationModel {
  const allows = (key: string) => input.allowedPermissionKeys.has(key);
  const primary = [destination("/", "Inicio", "chart", ["/"])];
  const more: MobileDestination[] = [];
  const quickActions: MobileAction[] = [];

  if (allows("clientes.ver")) primary.push(destination("/customers", "Clientes", "user"));
  if (allows("presupuestos.ver")) primary.push(destination("/quotes", "Presupuestos", "quote"));

  if (allows("pedidos.ver")) more.push(destination("/orders", "Pedidos", "cart"));
  if (allows("productos.ver")) more.push(destination("/prices", "Listas de precios", "download"));
  if (allows("cobranzas.ver")) more.push(destination("/payments/accounts", "Cuentas corrientes", "wallet", ["/payments"]));
  more.push(destination("/calendar", "Calendario", "calendar"));

  if (allows("clientes.crear")) quickActions.push({
    href: "/customers/new", label: "Crear cliente", description: "Dar de alta una cuenta nueva", icon: "user", permissionKey: "clientes.crear",
  });
  if (allows("presupuestos.crear")) quickActions.push({
    href: "/quotes/new", label: "Hacer presupuesto", description: "Cotizar y compartir con el cliente", icon: "quote", permissionKey: "presupuestos.crear",
  });
  if (allows("pedidos.crear")) quickActions.push({
    href: "/orders/new", label: "Cargar pedido", description: "Registrar una venta nueva", icon: "cart", permissionKey: "pedidos.crear",
  });
  if (allows("cobranzas.crear")) quickActions.push({
    href: "/payments/accounts", label: "Registrar pago", description: "Elegir una cuenta corriente y cargar el cobro", icon: "money", permissionKey: "cobranzas.crear",
  });

  return { primary, quickActions, more };
}
