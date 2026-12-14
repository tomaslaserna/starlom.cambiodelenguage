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
  reference: string;
};

export type ObligationPaymentState = {
  status: "idle" | "error" | "confirm-negative" | "success";
  message: string;
  confirmationToken?: string;
  values?: ObligationPaymentDraft;
};

export const initialObligationPaymentState: ObligationPaymentState = { status: "idle", message: "" };
