import { z } from "zod";

const requestId = z.uuid("Identificador de solicitud inválido").transform((id) => id.toLowerCase());
const accountId = z.string().regex(/^[1-9]\d*$/, "Cuenta inválida");
const amount = z.number().int().positive().max(999999999999);
const text = (max: number) => z.string().trim().min(1).max(max);
export const dailyDate = z.iso.date("Fecha inválida").regex(/^20/, "Fecha inválida");
const allowNegativeConfirmed = z.boolean("Confirmación de saldo inválida").default(false);

const expense = z.object({
  requestId,
  date: dailyDate,
  concept: text(150),
  detail: text(1000),
  grossCents: amount,
  vatRate: z.number().min(0).max(100).multipleOf(0.01),
  vatRecoverable: z.boolean(),
});
export const occasionalExpenseInput = z.discriminatedUnion("settlementMode", [
  expense.extend({ settlementMode: z.literal("paid"), accountId, allowNegativeConfirmed }).strict(),
  expense.extend({ settlementMode: z.literal("pending"), dueDate: dailyDate }).strict(),
]);
export const movementInput = z.strictObject({
  requestId,
  accountId,
  date: dailyDate,
  direction: z.enum(["inflow", "outflow"]),
  amountCents: amount,
  concept: text(240),
  notes: z.string().trim().max(2000).default(""),
  allowNegativeConfirmed,
});
export const outgoingClearInput = z.strictObject({
  echeqId: accountId,
  settlementDate: dailyDate,
  expected: z.strictObject({ amountCents: z.number().int().positive(), accountId, correctionId: accountId.optional() }).optional(),
  earlyPaymentConfirmed: z.boolean().default(false),
  allowNegativeConfirmed,
});
export type TreasuryMovementInput = z.input<typeof movementInput>;
export type OutgoingClearInput = z.input<typeof outgoingClearInput>;

export const transferInput = z.strictObject({
  requestId,
  fromAccountId: accountId,
  toAccountId: accountId,
  date: dailyDate,
  amountCents: amount,
  concept: text(240).default("Transferencia entre cuentas"),
  allowNegativeConfirmed,
});
export const accountInput = z.strictObject({
  requestId,
  name: text(120),
  accountType: z.enum(["cash", "bank", "wallet", "other"]),
  institution: z.string().trim().max(150).default(""),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/),
});
export const accountUpdateInput = accountInput.extend({ accountId });
export const instrumentInput = z.strictObject({
  requestId,
  obligationId: z.uuid(),
  accountId,
  chequeNumber: z
    .string()
    .trim()
    .regex(/^\d{1,20}$/),
  beneficiary: text(150),
  dueDate: dailyDate,
  expectedPaidCents: z.number().int().nonnegative(),
  expectedBalanceCents: amount.optional(),
});
export const returnInstrumentInput = z.strictObject({
  requestId, echeqId: accountId, status: z.enum(["returned", "cancelled"]), reason: text(1000).min(5),
});
export const correctDebitInput = z.strictObject({
  requestId, echeqId: accountId, movementId: accountId, date: dailyDate, reason: text(1000).min(5),
});
export type ReturnInstrumentInput = z.input<typeof returnInstrumentInput>;
export type CorrectDebitInput = z.input<typeof correctDebitInput>;

export type OccasionalExpenseInput = z.input<typeof occasionalExpenseInput>;
export type TransferTreasuryInput = z.input<typeof transferInput>;
export type TreasuryAccountInput = z.input<typeof accountInput>;
export type UpdateTreasuryAccountInput = z.input<typeof accountUpdateInput>;
export type InstrumentObligationInput = z.input<typeof instrumentInput>;
