export type ManualOutflowDraft = {
  operation: "outflow";
  month: string;
  requestId: string;
  accountId: string;
  date: string;
  amount: string;
  concept: string;
  notes: string;
};

export type TreasuryTransferDraft = {
  operation: "transfer";
  month: string;
  requestId: string;
  fromAccountId: string;
  toAccountId: string;
  date: string;
  amount: string;
  concept: string;
};

export type TreasuryActionState = {
  status: "idle" | "error" | "confirm-negative" | "success";
  message: string;
  confirmationToken?: string;
  values?: ManualOutflowDraft | TreasuryTransferDraft;
};

export const initialTreasuryActionState: TreasuryActionState = { status: "idle", message: "" };
