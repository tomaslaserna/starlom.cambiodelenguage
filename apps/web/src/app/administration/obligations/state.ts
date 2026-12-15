export type ObligationPaymentDraft = {
  kind: "cost" | "supplier" | "echeq" | "projected";
  source: "" | "impuesto" | "servicio" | "manual";
  obligationId: string;
  requestId: string;
  month: string;
  accountId: string;
  date: string;
  amount: string;
  expectedPaidCents: string;
  earlyPaymentConfirmed?: boolean;
  correctionId?: string;
  reference: string;
};

export type ObligationPaymentState = {
  status: "idle" | "error" | "confirm-negative" | "success";
  message: string;
  confirmationToken?: string;
  values?: ObligationPaymentDraft;
};

export const initialObligationPaymentState: ObligationPaymentState = { status: "idle", message: "" };


export type SalaryConfirmationDraft = {
  intent: "confirm" | "pay";
  salaryCostId: string;
  period: string;
  requestId: string;
  amount: string;
  expectedBaseCents: string;
  note: string;
  date: string;
  accountId: string;
  paymentAmount: string;
  reference: string;
  earlyPaymentConfirmed: boolean;
};

export type SalaryConfirmationState = Omit<ObligationPaymentState, "values"> & {
  values?: SalaryConfirmationDraft;
};

export const initialSalaryConfirmationState: SalaryConfirmationState = { status: "idle", message: "" };
