import type { ObligationPaymentState } from "./state";

export function PaymentFeedback({ state }: { state: ObligationPaymentState }) {
  if (!state.message) return null;

  return (
    <div
      className={state.status === "success"
        ? "rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        : "rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"}
      role={state.status === "success" ? "status" : "alert"}
    >
      <p>{state.message}</p>
    </div>
  );
}
