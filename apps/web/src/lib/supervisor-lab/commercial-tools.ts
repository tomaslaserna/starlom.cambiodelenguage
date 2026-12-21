import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { AuthSession } from "@/lib/auth";
import { ORDERS_CREATE_PERMISSION, sessionAllows, sessionCanReadCollections } from "@/lib/route-auth";
import { getReceivables } from "@/lib/supervisor-lab/receivables";
import { getCustomerOrderPrices } from "@/lib/supervisor-lab/order-prices";

export function createCommercialTools(session: AuthSession) {
  return {
    getReceivables: tool({
      description: "Qué, cuánto y a quién cobrar hasta una fecha. Saldos pendientes netos de pagos, vencidos, de hoy y próximos por cliente. Para cualquier perfil autorizado. Incluye vencidos anteriores salvo que se indique from.",
      inputSchema: z.object({
        through: z.iso.date().describe("Último día incluido AAAA-MM-DD. Antes de enero significa hasta el 31 de diciembre."),
        from: z.iso.date().optional().describe("Solo para un rango explícito de vencimientos. Omitir para incluir atrasos."),
        offset: z.number().int().min(0).max(100000).optional(),
      }),
      execute: async ({ through, from, offset }) => {
        if (!await sessionCanReadCollections(session)) return { clarification: "Sin permiso de lectura de cobranzas." };
        if (from && from > through) return { clarification: "El inicio debe ser anterior o igual al fin del período." };
        return getReceivables(session, through, from, offset);
      },
    }),
    getCustomerOrderPrices: tool({
      description: "Cotiza un borrador con la lista vigente del cliente y las reglas de Cargar pedido. Devuelve netos por renglón, IVA y total si corresponde. No guarda ni autoriza. Pasá todos los productos en una llamada.",
      inputSchema: z.object({
        search: z.string().trim().min(2).max(120).describe("Nombre o CUIT del cliente"),
        items: z.array(z.object({
          product: z.string().trim().min(2).max(200).describe("Nombre ERP exacto o SKU del patrón. Si falta, palabras clave con medida original, sin cantidad pedida."),
          quantity: z.number().int().positive().max(100000),
          unit: z.enum(["unidad", "pack"]).describe("Unidad pedida, sin multiplicar por la presentación."),
        })).min(1).max(30),
      }),
      execute: async ({ search, items }) => {
        if (!await sessionAllows(session, [ORDERS_CREATE_PERMISSION])) return { clarification: "Sin acceso a Cargar pedido." };
        return getCustomerOrderPrices(session, search, items);
      },
    }),
  };
}
