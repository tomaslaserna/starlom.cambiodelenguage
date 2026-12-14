import type { ObligationPaymentState } from "./state";

export function PaymentFeedback({ state }: { state: ObligationPaymentState }) {
  if (!state.message) return null;
  const pendingRequest = state.message.startsWith("Hay una solicitud anterior pendiente:");

  return (
    <div
      className={state.status === "success"
        ? "rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        : "rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"}
      role={state.status === "success" ? "status" : "alert"}
    >
      <p>{state.message}</p>
      {pendingRequest ? (
        <a className="mt-2 inline-block font-black underline" href="/admin/approvals">
          Revisar solicitudes pendientes
        </a>
      ) : null}
    </div>
  );
}
