import "server-only";

import { tool } from "ai";
import { z } from "zod";
import type { AuthSession } from "@/lib/auth";
import { createActionProposal } from "@/lib/supervisor-lab/action-proposals";
import { LEAD_BUSINESS_SEGMENTS } from "@/lib/leads-domain";
import {prepareProspectAssignment,prepareProspectForSeller} from '@/lib/prospect-assignment';

const recurrenceSchema = z.object({
  type: z.enum(["none", "daily", "weekly", "monthly"]),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
}).strict();

export function createSupervisorActionTools(session: AuthSession) {
  return {
    proposeReminder: tool({
      description: "Prepara un recordatorio para confirmación humana. No lo crea todavía. Usar solo si título y fecha/hora son inequívocos; si faltan, preguntar antes.",
      inputSchema: z.object({
        requestText: z.string().trim().min(1).max(4000),
        title: z.string().trim().min(1).max(180),
        description: z.string().trim().max(2000).optional().default(""),
        deadline: z.string().datetime({ offset: true }),
        assignedTo: z.string().trim().max(160).optional().default(""),
        recurrence: recurrenceSchema.optional().default({ type: "none" }),
      }).strict(),
      execute: async ({ requestText, ...payload }) => ({
        proposal: await createActionProposal(session, {
          actionType: "calendar_reminder",
          transcript: requestText,
          payload,
        }),
        sources: [{ label: "Calendario", href: "/calendar" }],
      }),
    }),
    proposeProspect: tool({
      description: "Prepara el alta de un prospecto para confirmación humana. No lo crea todavía. El nombre debe ser inequívoco; no inventar datos faltantes.",
      inputSchema: z.object({
        assignedTo:z.string().trim().max(160).optional().default(''),
        requestText: z.string().trim().min(1).max(4000),
        name: z.string().trim().min(1).max(160),
        phone: z.string().trim().max(80).optional().default(""),
        email: z.union([z.literal(""), z.string().trim().email().max(160)]).optional().default(""),
        locality: z.string().trim().max(160).optional().default(""),
        source: z.string().trim().max(120).optional().default("LA TIRRA"),
        nextFollowup: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).optional().default(""),
        notes: z.string().trim().max(2000).optional().default(""),
        businessSegment: z.string().trim().max(120).refine(
          (value) => !value || (LEAD_BUSINESS_SEGMENTS as readonly string[]).includes(value),
          "El rubro seleccionado no es válido",
        ).optional().default(""),
      }).strict(),
      execute: async ({ requestText, assignedTo, ...payload }) => ({
        ...(await prepareProspectForSeller(session,requestText,payload,assignedTo)),
        duplicates: [],
        sources: [{ label: "Prospectos", href: "/crm/leads" }],
      }),
    }),
    proposeProspectAssignment:tool({
      description:'Prepara la asignación de un prospecto registrado del CRM a un vendedor activo. Solo Administrador/Jefe. Buscar por nombre o teléfono; si hay varios resultados o ninguno, pedir aclaración. No asigna hasta confirmar.',
      inputSchema:z.object({requestText:z.string().trim().min(1).max(4000),prospectQuery:z.string().trim().min(2).max(160),sellerQuery:z.string().trim().min(2).max(160)}).strict(),
      execute:async({requestText,prospectQuery,sellerQuery})=>prepareProspectAssignment(session,requestText,prospectQuery,sellerQuery),
    }),
  };
}

