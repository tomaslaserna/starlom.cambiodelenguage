import { z } from "zod";
import { LEAD_BUSINESS_SEGMENTS } from "@/lib/leads-domain";

export const TIRRA_ACTION_TYPES = ["calendar_reminder", "prospect_create", "prospect_assign"] as const;
export type TirraActionType = (typeof TIRRA_ACTION_TYPES)[number];

const isoInstant = z.string().max(40, "La fecha no puede superar 40 caracteres").refine(
  (value) => /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value)),
  "La fecha y hora no es válida",
);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha no es válida");
const optionalText = (max: number) => z.string().trim().max(max, `El texto no puede superar ${max} caracteres`).default("");

const reminderSchema = z.object({
  title: z.string().trim().min(1, "El título es obligatorio").max(180, "El título no puede superar 180 caracteres"),
  description: optionalText(2000),
  deadline: isoInstant,
  assignedTo: optionalText(160),
  recurrence: z.object({
    type: z.enum(["none", "daily", "weekly", "monthly"]),
    dayOfMonth: z.number().int().min(1).max(31).optional(),
    dayOfWeek: z.number().int().min(0).max(6).optional(),
    time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  }).strict().default({ type: "none" }),
}).strict();

const prospectSchema = z.object({
  assignedSellerId: z.string().uuid().optional(),
  assignedSellerName: z.string().trim().min(1).max(160).optional(),
  name: z.string().trim().min(1, "El nombre es obligatorio").max(160, "El nombre no puede superar 160 caracteres"),
  phone: optionalText(80),
  email: z.union([z.literal(""), z.string().trim().email("El email no es válido").max(160)]).default(""),
  locality: optionalText(160),
  source: optionalText(120).transform((value) => value || "LA TIRRA"),
  nextFollowup: z.union([z.literal(""), isoDate]).nullable().optional().transform((value) => value || null),
  notes: optionalText(2000),
  businessSegment: optionalText(120).refine(
    (value) => !value || (LEAD_BUSINESS_SEGMENTS as readonly string[]).includes(value),
    "El rubro seleccionado no es válido",
  ),
}).strict();

const assignmentSchema = z.object({expectedSourceFingerprint:z.string().length(64).optional(),effectivePreviousSeller:z.string().max(200).optional(),expectedProspectOwnerId:z.string().uuid().nullable().optional(),leadId:z.string().uuid(),leadName:z.string().trim().min(1).max(160),expectedSeller:z.string().max(160),sellerId:z.string().uuid(),sellerName:z.string().trim().min(1).max(160)}).strict();

const confirmationSchema = z.object({
  decision: z.enum(["confirm", "confirm_duplicate"], { message: "Confirmación inválida" }),
}).strict();

function actionType(value: string): TirraActionType {
  if ((TIRRA_ACTION_TYPES as readonly string[]).includes(value)) return value as TirraActionType;
  throw new Error("Acción de LA TIRRA no permitida");
}

export type TirraReminderPayload = z.infer<typeof reminderSchema>;
export type TirraProspectPayload = z.infer<typeof prospectSchema>;
export type TirraAssignmentPayload = z.infer<typeof assignmentSchema>;
export type TirraActionPayload = TirraReminderPayload | TirraProspectPayload | TirraAssignmentPayload;
export type TirraConfirmation = z.infer<typeof confirmationSchema>;

function parseWithClearError<T>(schema: z.ZodType<T>, value: unknown, fallback: string): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  if (issue?.code === "unrecognized_keys") throw new Error("Campo no reconocido");
  if (issue?.path[0] === "name" && issue.code === "invalid_type") throw new Error("El nombre es obligatorio");
  throw new Error(issue?.message || fallback);
}

export function parseTirraActionPayload(type: string, value: unknown): TirraActionPayload {
  if(actionType(type)==='prospect_assign')return parseWithClearError(assignmentSchema,value,'Asignación inválida');
  return actionType(type) === "calendar_reminder"
    ? parseWithClearError(reminderSchema, value, "Recordatorio inválido")
    : parseWithClearError(prospectSchema, value, "Prospecto inválido");
}

export function parseTirraConfirmation(value: unknown): TirraConfirmation {
  return parseWithClearError(confirmationSchema, value, "Confirmación inválida");
}

