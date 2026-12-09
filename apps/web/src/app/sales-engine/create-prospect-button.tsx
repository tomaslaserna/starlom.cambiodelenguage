"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AppIcon, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { LEAD_BUSINESS_SEGMENTS } from "@/lib/leads-domain";
import { createSalesEngineProspectAction } from "./actions";

type Props = { defaultFollowupOn: string; minFollowupOn: string };

export function CreateProspectButton({ defaultFollowupOn, minFollowupOn }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function open() {
    setError("");
    setNotice("");
    dialog.current?.showModal();
  }

  function submit(formData: FormData) {
    setError("");
    startTransition(async () => {
      try {
        const result = await createSalesEngineProspectAction(formData);
        if (result.error) {
          setError(result.error);
          return;
        }
        form.current?.reset();
        dialog.current?.close();
        setNotice("Prospecto guardado. Ya está disponible en Base prospectos.");
        router.refresh();
      } catch {
        setError("No se pudo guardar. Tus datos siguen en el formulario; intentá nuevamente.");
      }
    });
  }

  return (
    <div className="grid gap-2">
      <Button leadingIcon={<AppIcon className="h-4 w-4" name="user" />} onClick={open} variant="secondary">
        Nuevo prospecto
      </Button>
      {notice ? <p className="max-w-xs text-xs font-medium text-emerald-700" role="status">{notice}</p> : null}
      <dialog
        aria-labelledby="create-prospect-title"
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto rounded-2xl border border-[#dce3ec] bg-white p-0 text-[#172033] shadow-2xl backdrop:bg-slate-950/40"
        onCancel={(event) => { if (pending) event.preventDefault(); }}
        ref={dialog}
      >
        <div className="border-b border-[#e5ebf4] px-6 py-5">
          <h2 className="text-xl font-bold" id="create-prospect-title">Nuevo prospecto</h2>
          <p className="mt-1 text-sm text-slate-500">Queda asignado a tu cuenta. Completá los datos que tengas disponibles.</p>
        </div>
        <form
          onSubmit={(event) => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}
          ref={form}
        >
          <fieldset className="grid gap-4 px-6 py-5 sm:grid-cols-2" disabled={pending}>
            <Field htmlFor="prospect-name" label="Nombre / negocio"><Input id="prospect-name" maxLength={200} name="name" required /></Field>
            <Field htmlFor="prospect-phone" label="Teléfono / WhatsApp"><Input autoComplete="tel" id="prospect-phone" maxLength={60} name="phone" type="tel" /></Field>
            <Field htmlFor="prospect-segment" label="Rubro"><Select defaultValue="" id="prospect-segment" name="businessSegment"><option value="">Sin especificar</option>{LEAD_BUSINESS_SEGMENTS.map((segment) => <option key={segment} value={segment}>{segment}</option>)}</Select></Field>
            <Field htmlFor="prospect-followup" label="Próximo contacto"><Input defaultValue={defaultFollowupOn} id="prospect-followup" min={minFollowupOn} name="nextFollowup" required type="date" /></Field>
            <details className="rounded-xl border border-[#dce3ec] p-3 sm:col-span-2">
              <summary className="cursor-pointer text-sm font-semibold">Agregar más datos</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field htmlFor="prospect-locality" label="Zona / localidad"><Input id="prospect-locality" maxLength={150} name="locality" /></Field>
                <Field htmlFor="prospect-source" label="Origen"><Input id="prospect-source" maxLength={150} name="source" placeholder="Recomendación, visita, redes..." /></Field>
                <Field htmlFor="prospect-email" label="Email"><Input autoComplete="email" id="prospect-email" maxLength={254} name="email" type="email" /></Field>
              </div>
              <div className="mt-3"><Field htmlFor="prospect-notes" label="Necesidad / notas"><Textarea id="prospect-notes" maxLength={2000} name="notes" placeholder="Qué necesita y cuál es el próximo paso" rows={3} /></Field></div>
            </details>
          </fieldset>
          {error ? <p className="mx-6 mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700" role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2 border-t border-[#e5ebf4] px-6 py-4">
            <Button disabled={pending} onClick={() => dialog.current?.close()} variant="secondary">Cancelar</Button>
            <Button isLoading={pending} loadingLabel="Guardando…" type="submit">Guardar prospecto</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
