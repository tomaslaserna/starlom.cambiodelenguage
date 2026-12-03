"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { getToolName, isToolUIPart } from "ai";
import { Button, Card, Textarea } from "@/components/ui";
import { MessageResponse } from "@/components/ai-elements/message";
import { TirraActionCard } from "@/components/tirra/tirra-action-card";
import type { TirraChatController, TirraClientProposal } from "@/components/tirra/tirra-chat-controller";
import { supervisorToolStateLabel } from "@/lib/supervisor-lab/tool-state";

function toolLabel(toolName: string) {
  return ({
    searchCustomers: "Buscando clientes", getCustomerHistory: "Consultando historial",
    getCustomerOrderSummary: "Calculando frecuencia e importes", getCustomerCommercialBrief: "Preparando resumen comercial",
    getCustomerDocuments: "Buscando comprobantes", getCustomerAccountBalance: "Consultando cuenta corriente",
    getCustomerInvoices: "Buscando facturas", getInvoiceByNumber: "Buscando comprobante fiscal",
    getCustomerProductPattern: "Analizando patrón de compra", getOperationalSnapshot: "Revisando pendientes",
    getWorkPriorities: "Preparando tus prioridades", getSalesMetrics: "Calculando ventas",
    getErpGuide: "Buscando la pantalla correcta", searchCompanyManual: "Consultando el manual Starlim",
    getCleaningAdvice: "Analizando la solución de limpieza", proposeReminder: "Preparando recordatorio",
    proposeProspect: "Preparando prospecto",
  } as Record<string, string>)[toolName] ?? "Consultando el ERP";
}

function proposalFromOutput(output: unknown): TirraClientProposal | null {
  if (!output || typeof output !== "object" || !("proposal" in output)) return null;
  const proposal = (output as { proposal?: unknown }).proposal;
  if (!proposal || typeof proposal !== "object" || !("id" in proposal) || !("actionType" in proposal)) return null;
  return proposal as TirraClientProposal;
}

export function TirraConversation({ controller, variant }: { controller: TirraChatController; variant: "page" | "floating" }) {
  const conversationRef = useRef<HTMLDivElement>(null);
  const followConversation = useRef(true);
  const [input, setInput] = useState("");
  const [expandedChat, setExpandedChat] = useState(false);
  const { messages, status, error, busy, loadingHistory } = controller;
  const lastMessage = messages.at(-1);
  const completedWithoutText = !busy && lastMessage?.role === "assistant"
    && lastMessage.parts.some((part) => isToolUIPart(part) && part.state === "output-available")
    && !lastMessage.parts.some((part) => part.type === "text" && part.text.trim());
  const lastUserText = [...messages].reverse().find((message) => message.role === "user")
    ?.parts.find((part) => part.type === "text")?.text ?? "";

  useEffect(() => {
    const conversation = conversationRef.current;
    if (!conversation || loadingHistory || !followConversation.current) return;
    conversation.scrollTop = conversation.scrollHeight;
  }, [messages, status, loadingHistory]);

  useEffect(() => {
    if (!expandedChat) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setExpandedChat(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [expandedChat]);

  function submitText(text: string) {
    followConversation.current = true;
    if (controller.submitText(text)) setInput("");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitText(input);
  }

  const pageClass = expandedChat
    ? "fixed inset-3 z-[80] grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-hidden border-[#c9d8ec] shadow-[0_28px_80px_rgba(15,23,42,0.28)] sm:inset-6"
    : "grid h-[calc(100dvh-10.5rem)] min-h-56 min-w-0 scroll-mt-5 grid-rows-[minmax(0,1fr)_auto] overflow-hidden border-[#c9d8ec] shadow-[0_18px_44px_rgba(15,23,42,0.08)] lg:h-[calc(100dvh-7.25rem)]";

  return (
    <Card aria-label="Área de conversación con LA TIRRA" className={variant === "page" ? pageClass : "grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] overflow-hidden border-0 shadow-none"} id={variant === "page" ? "tirra-conversation" : undefined}>
      <div aria-live="polite" ref={conversationRef} onScroll={(event) => { const node = event.currentTarget; followConversation.current = node.scrollHeight - node.scrollTop - node.clientHeight < 96; }} className="grid min-h-0 min-w-0 content-start gap-5 overflow-x-hidden overflow-y-auto bg-white p-4 sm:p-6">
        {loadingHistory ? <div className="sr-only">Recuperando tu conversación de las últimas 48 horas…</div> : null}
        {messages.map((message) => (
          <div className={message.role === "user" ? "ml-auto min-w-0 max-w-[92%] sm:max-w-[76%]" : "mr-auto min-w-0 max-w-[1100px]"} key={message.id}>
            <div className={message.role === "user" ? "min-w-0 break-words rounded-[14px] bg-[#075ac7] px-3 py-3 text-sm font-medium text-white shadow-sm sm:px-4" : "grid min-w-0 gap-2 overflow-hidden break-words rounded-[14px] border border-[#d9e2ef] bg-white px-3 py-3 text-sm text-[#0f172a] shadow-sm sm:px-4"}>
              {message.parts.map((part, index) => {
                if (part.type === "text") return message.role === "assistant" ? <MessageResponse key={`${message.id}-${index}`}>{part.text}</MessageResponse> : <div className="whitespace-pre-wrap leading-6" key={`${message.id}-${index}`}>{part.text}</div>;
                if (part.type === "source-url") return <a className="font-bold text-[#075ac7] underline" href={part.url} key={`${message.id}-${index}`} rel="noreferrer" target="_blank">{part.title ?? "Fuente"}</a>;
                if (isToolUIPart(part)) {
                  const proposal = part.state === "output-available" ? proposalFromOutput(part.output) : null;
                  if (proposal) return <TirraActionCard controller={controller} key={part.toolCallId} proposal={proposal} />;
                  return <div className="rounded-lg bg-[#f1f5f9] px-3 py-2 text-xs font-bold text-[#475569]" key={part.toolCallId}>{toolLabel(getToolName(part))} · {supervisorToolStateLabel(part.state, busy)}</div>;
                }
                return null;
              })}
            </div>
          </div>
        ))}
        {error ? <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-4 py-3 text-sm font-semibold text-[#b91c1c]">No se pudo completar la consulta. Reintentá o avisá al administrador.</div> : null}
        {controller.timedOut ? <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-sm font-semibold text-[#92400e]">La consulta superó los 75 segundos y fue detenida. Probá nuevamente.</div> : null}
        {completedWithoutText ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-sm font-semibold text-[#92400e]"><span>La consulta terminó, pero no se redactó la respuesta.</span><Button disabled={!lastUserText} onClick={() => submitText(lastUserText)} size="sm" type="button" variant="secondary">Reintentar respuesta</Button></div> : null}
        {controller.memoryError ? <div className="rounded-lg border border-[#fde68a] bg-[#fffbeb] px-4 py-3 text-sm font-semibold text-[#92400e]">{controller.memoryError}. Podés seguir usando LA TIRRA.</div> : null}
      </div>
      <form className="grid min-w-0 gap-3 border-t border-[#d9e2ef] bg-[#f8fafc] p-3 sm:p-4" onSubmit={onSubmit}>
        <Textarea aria-label="Consulta para LA TIRRA ia.1.1" disabled={busy || loadingHistory} maxLength={2000} onChange={(event) => setInput(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submitText(input); } }} placeholder="Escribí tu consulta…" rows={variant === "floating" ? 1 : 2} value={input} />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {variant === "page" && (messages.length > 0 || expandedChat) ? <Button onClick={() => setExpandedChat((value) => !value)} size="sm" type="button" variant="secondary">{expandedChat ? "Volver al tamaño normal" : "Ampliar lectura"}</Button> : null}
          {messages.length > 0 ? <Button disabled={busy || controller.clearingHistory || loadingHistory} onClick={() => void controller.startNewConversation()} size="sm" type="button" variant="secondary">{controller.clearingHistory ? "Borrando…" : "Nueva conversación"}</Button> : null}
          {busy ? <Button onClick={() => void controller.stop()} type="button" variant="secondary">Detener</Button> : <Button disabled={!input.trim() || loadingHistory} type="submit">Consultar</Button>}
        </div>
      </form>
    </Card>
  );
}

