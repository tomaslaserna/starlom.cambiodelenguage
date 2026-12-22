"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { completeSalesMissionAction } from "../actions";
import { closePipelineLeadAsLostAction, closePipelineQuoteAsLostAction } from "./actions";

type ActionDialogProps = {
  operation: "lose" | "reschedule";
  source: "lead" | "quote";
  documentId: string;
  accountName: string;
};

const PipelineAction = createContext<(target: ActionDialogProps | null) => void>(() => {});

export function SalesPipelineActions({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<ActionDialogProps | null>(null);
  return (
    <PipelineAction.Provider value={setTarget}>
      {children}
      {target ? <SalesPipelineActionDialog {...target} /> : null}
    </PipelineAction.Provider>
  );
}

export function SalesPipelineActionButton(props: ActionDialogProps) {
  const select = useContext(PipelineAction);
  const losing = props.operation === "lose";
  return (
    <Button aria-haspopup="dialog" onClick={() => select(props)} size="sm" variant={losing ? "danger" : "outline"}>
      {losing ? "Cerrar como perdido" : "Reprogramar"}
    </Button>
  );
}

export function SalesPipelineActionDialog({ operation, source, documentId, accountName }: ActionDialogProps) {
  const select = useContext(PipelineAction);
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const losing = operation === "lose";
  const quote = source === "quote";
  const label = losing ? "Cerrar como perdido" : "Reprogramar";

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");

    startTransition(async () => {
      try {
        if (losing) {
          data.set(quote ? "quoteId" : "leadId", documentId);
          const close = quote ? closePipelineQuoteAsLostAction : closePipelineLeadAsLostAction;
          const result = await close(data);
          if (!result.ok) {
            setError(result.error);
            return;
          }
        } else {
          data.set("completed", "yes");
          data.set("kind", "presupuesto");
          data.set("missionKey", `quote-${documentId}`);
          data.set("entityId", documentId);
          const result = await completeSalesMissionAction(data);
          if (result.error) {
            setError(result.error);
            return;
          }
          router.refresh();
        }
        form.reset();
        dialog.current?.close();
      } catch {
        setError("No se pudo guardar el cambio. Intentá nuevamente.");
      }
    });
  }

  return (
    <dialog
      aria-labelledby={titleId}
      className="m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-md rounded-[var(--radius-xl)] border border-[color:var(--border)] bg-[color:var(--panel)] p-0 text-[color:var(--foreground)] shadow-xl backdrop:bg-[#0f172a]/45"
      onCancel={(event) => { if (pending) event.preventDefault(); }}
      onClose={() => select(null)}
      ref={dialog}
    >
      <form className="grid gap-4 p-5" onSubmit={submit}>
        <div className="grid gap-1">
          <h3 className="erp-text-title-sm font-bold" id={titleId}>{label}</h3>
          <p className="erp-text-body-sm [overflow-wrap:anywhere]">{accountName}</p>
          {losing ? (
            <p className="erp-text-body-sm text-[color:var(--muted)]">
              {quote ? "El presupuesto pasará a Rechazado y dejará de tener seguimientos pendientes." : "El prospecto pasará a Descartado y se guardará el motivo en su historial."}
            </p>
          ) : null}
        </div>
        {losing ? (
          <Field htmlFor={fieldId} label="Motivo de la pérdida" required>
            <Textarea id={fieldId} maxLength={500} name="reason" required rows={3} />
          </Field>
        ) : (
          <>
            <Field htmlFor={fieldId} label="Próximo contacto" required>
              <Input id={fieldId} name="nextFollowupOn" required type="date" />
            </Field>
            <Field htmlFor={`${fieldId}-notes`} label="Nota de seguimiento">
              <Textarea id={`${fieldId}-notes`} maxLength={500} name="notes" rows={2} />
            </Field>
          </>
        )}
        {error ? <p className="erp-text-body-sm text-[color:var(--danger)]" role="alert">{error}</p> : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={pending} onClick={() => dialog.current?.close()} variant="ghost">Cancelar</Button>
          <Button isLoading={pending} type="submit" variant={losing ? "danger" : "primary"}>
            {losing ? "Confirmar pérdida" : "Guardar seguimiento"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
