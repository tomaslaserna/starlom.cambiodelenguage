export type OccasionalExpenseActionState = {
  status: "idle" | "error" | "success";
  message: string;
};

export type RecurringCostActionState = OccasionalExpenseActionState;

export const initialOccasionalExpenseState: OccasionalExpenseActionState = {
  status: "idle",
  message: "",
};

export const initialRecurringCostState: RecurringCostActionState = initialOccasionalExpenseState;
