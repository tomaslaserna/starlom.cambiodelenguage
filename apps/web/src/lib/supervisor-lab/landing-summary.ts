import "server-only";

import type { AuthSession } from "@/lib/auth";
import { normalizeRole } from "@/lib/auth";
import { getVendorClients, hasAllCustomerAccess } from "@/lib/crm";
import { readCollectionPriorities } from "@/lib/supervisor-lab/receivables";
import { localDateIso } from "@/lib/timezone";
import { queryWithCompanyContext } from "@/lib/db";
import { getSupervisorOperationalSnapshot } from "@/lib/supervisor-lab/read-model";
import { getLeadFollowupAgenda } from "@/lib/leads";

export type SupervisorLandingCard = {
  label: string;
  value: number;
  detail: string;
  href: string;
  tone: "info" | "warning" | "success" | "neutral";
};

export type SupervisorLandingSummary = {
  mode: "sales" | "administrative";
  profileLabel: string;
  greeting: string;
  description: string;
  cards: SupervisorLandingCard[];
  quickPrompts: string[];
  details: Record<string, unknown>;
};

async function getCollectionPriorities(session: AuthSession) {
  const today = localDateIso();
  const end = new Date(today + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 6);
  return readCollectionPriorities(session, end.toISOString().slice(0, 10), today);
}

export async function getSupervisorLandingSummary(session: AuthSession): Promise<SupervisorLandingSummary> {
  const firstName = (session.displayName || session.username || "equipo").trim().split(/\s+/)[0];
  if (normalizeRole(session.role) === "vendedor") {
    const [clients, collections, leadAgenda] = await Promise.all([
      getVendorClients(session),
      getCollectionPriorities(session),
      getLeadFollowupAgenda(session),
    ]);
    const approaching = clients.groups.contactar ?? [];
    const overdueCustomers = [...(clients.groups.riesgo ?? []), ...(clients.groups.perdido ?? [])];
    const todayCollections = collections.filter((item) => item.status === "today");
    const weekCollections = collections.filter((item) => item.status !== "overdue");
    const unique = (items: typeof collections) => new Set(items.map((item) => item.clientId)).size;

    return {
      mode: "sales",
      profileLabel: (await hasAllCustomerAccess(session)) ? "Vendedor principal" : "Vendedor",
      greeting: `Hola, ${firstName}. Este es tu seguimiento comercial de hoy.`,
      description: "Recompra y cobranzas calculadas con el historial y las condiciones de pago del ERP.",
      cards: [
        { label: "Cerca de recomprar", value: approaching.length, detail: "Clientes dentro de su ventana habitual", href: "/sales-engine", tone: "info" },
        { label: "Recompra atrasada", value: overdueCustomers.length, detail: "Clientes fuera de su ritmo habitual", href: "/sales-engine", tone: overdueCustomers.length ? "warning" : "success" },
        { label: "Cobrar hoy", value: unique(todayCollections), detail: "Clientes con saldo que vence hoy", href: "/payments/accounts", tone: todayCollections.length ? "warning" : "success" },
        { label: "Cobrar esta semana", value: unique(weekCollections), detail: "Clientes con vencimiento en los próximos 7 días", href: "/payments/accounts", tone: "neutral" },
      ],
      quickPrompts: [
        "¿Qué clientes debería contactar hoy?",
        "¿Qué clientes debería cobrar esta semana?",
        "¿Qué clientes están atrasados respecto de su compra habitual?",
        "Quiero pasar en limpio un pedido informal de un cliente.",
      ],
      details: {
        approachingCustomers: approaching,
        overdueCustomers,
        collectionPriorities: collections,
        leadContactsToday: leadAgenda.filter((lead) => !lead.contactedToday).map((lead) => ({
          id: lead.id,
          name: lead.name,
          phone: lead.phone,
          stage: lead.stage,
          dueDate: lead.nextFollowup,
          reason: lead.nextFollowup ? `Seguimiento programado para ${lead.nextFollowup}` : "Lead sin fecha de seguimiento",
          href: "/sales-engine",
        })),
      },
    };
  }

  const [snapshot, fiscal] = await Promise.all([
    getSupervisorOperationalSnapshot(session),
    queryWithCompanyContext<{ id: string; customer_name: string; number: string }>(
      session.companyId,
      `SELECT request.id::text,
              COALESCE(c.display_name, 'Cliente sin identificar') AS customer_name,
              COALESCE(NULLIF(s.sale_number, ''), 'P-' || COALESCE(s.commercial_number::text, '')) AS number
         FROM app_solicitudes request
         LEFT JOIN sales s
           ON s.id::text = request.metadata->>'saleId'
          AND s.empresa_id = request.empresa_id
         LEFT JOIN clients c ON c.id = s.client_id AND c.empresa_id = s.empresa_id
        WHERE request.empresa_id = $1
          AND request.estado = 'pendiente'
          AND request.metadata->>'action' = 'fiscal_invoice'
        ORDER BY request.created_at ASC`,
      [session.companyId],
      { cache: false },
    ),
  ]);
  const pendingApproval = snapshot.orders.filter((order) => order.status === "pending_approval");
  const pendingDelivery = snapshot.orders.filter((order) => order.status === "authorized");
  const currentMonth = new Date().toLocaleDateString("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
  });
  const currentMonthFiscalDecisions = snapshot.sales.filter((sale) => sale.saleDate.startsWith(currentMonth));

  return {
    mode: "administrative",
    profileLabel: normalizeRole(session.role) === "operador" ? "Administrativo auxiliar" : "Administrador general",
    greeting: `Hola, ${firstName}. Estas son tus prioridades administrativas.`,
    description: "Pendientes operativos y fiscales obtenidos del estado actual del ERP.",
    cards: [
      { label: "Facturas solicitadas", value: fiscal.rows.length, detail: "Solicitudes pendientes de aprobación fiscal", href: "/billing", tone: fiscal.rows.length ? "warning" : "success" },
      { label: "Pedidos por autorizar", value: pendingApproval.length, detail: "Pedidos todavía cargados", href: "/orders", tone: pendingApproval.length ? "warning" : "success" },
      { label: "Entregas por confirmar", value: pendingDelivery.length, detail: "Pedidos autorizados aún no entregados", href: "/orders", tone: pendingDelivery.length ? "info" : "success" },
      { label: "Decisión fiscal del mes", value: currentMonthFiscalDecisions.length, detail: "Ventas del mes entregadas sin decisión fiscal", href: "/billing", tone: "neutral" },
    ],
    quickPrompts: [
      "¿Qué facturas solicitadas están pendientes de realizar?",
      "¿Qué pedidos están pendientes de autorizar?",
      "¿Qué pedidos debería revisar para marcar como entregados?",
      "¿Qué ventas todavía necesitan una decisión fiscal?",
    ],
    details: {
      pendingFiscalRequests: fiscal.rows,
      pendingApprovalOrders: pendingApproval,
      pendingDeliveryOrders: pendingDelivery,
      pendingFiscalDecisions: currentMonthFiscalDecisions,
    },
  };
}
