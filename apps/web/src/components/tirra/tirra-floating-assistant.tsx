"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "@/components/ui";
import { TirraConversation } from "@/components/tirra/tirra-conversation";
import { useTirraChat } from "@/components/tirra/tirra-chat-controller";
import { lockTirraBackgroundScroll } from "@/components/tirra/tirra-scroll-lock";

export function TirraFloatingAssistant() {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [composerActive, setComposerActive] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const controller = useTirraChat();

  const requestClose = useCallback(() => {
    if (composerActive || controller.hasPendingAction) {
      setConfirmClose(true);
      return;
    }
    setOpen(false);
  }, [composerActive, controller.hasPendingAction]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setMounted(true));
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (!open) return;
    const opener = openerRef.current;
    closeRef.current?.focus();
    const unlockBackgroundScroll = lockTirraBackgroundScroll(document);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      unlockBackgroundScroll();
      window.removeEventListener("keydown", closeOnEscape);
      opener?.focus();
    };
  }, [open, requestClose]);

  if (!mounted) return null;
  return createPortal(
    <>
      <button
          aria-label="Abrir LA TIRRA por audio o texto"
          className={`${open ? "invisible" : "visible"} fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-[85] flex min-h-14 min-w-14 items-center justify-center rounded-full bg-[#075ac7] text-white shadow-[0_16px_40px_rgba(7,90,199,0.35)] transition hover:bg-[#064ba6] motion-reduce:transition-none lg:bottom-6 lg:right-6`}
          onClick={() => setOpen(true)}
          ref={openerRef}
          type="button"
        >
          <AppIcon className="h-6 w-6" name="microphone" />
      </button>
      {open ? (
        <div className="fixed inset-0 z-[90] min-w-0 max-w-[100vw] overflow-hidden overscroll-none">
          <button aria-label="Cerrar LA TIRRA" className="absolute inset-0 touch-none bg-[#0f172a]/35 backdrop-blur-[1px]" onClick={requestClose} type="button" />
          <section
            aria-label="Chat con LA TIRRA"
            aria-modal="true"
            className="absolute inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] top-16 grid w-full min-w-0 max-w-[100vw] overflow-hidden overscroll-none rounded-t-2xl border border-[#d9e2ef] bg-white shadow-[0_24px_80px_rgba(15,23,42,0.3)] transition motion-reduce:transition-none sm:inset-x-auto sm:bottom-20 sm:right-6 sm:top-auto sm:h-[min(720px,78dvh)] sm:w-[min(440px,calc(100vw-3rem))] sm:rounded-2xl lg:bottom-6"
            role="dialog"
            ref={panelRef}
          >
            <header className="flex min-h-14 items-center justify-between border-b border-[#d9e2ef] bg-[#075ac7] px-4 text-white">
              <div><strong className="block text-sm">LA TIRRA</strong><span className="text-xs text-white/80">Consultá o encomendá una tarea</span></div>
              <button aria-label="Cerrar asistente" className="flex min-h-11 min-w-11 items-center justify-center rounded-full border border-white/25 bg-white/10 text-xl" onClick={requestClose} ref={closeRef} type="button">×</button>
            </header>
            <div className="min-h-0 min-w-0 overflow-hidden"><TirraConversation controller={controller} onActivityChange={setComposerActive} variant="floating" /></div>
            {confirmClose ? (
              <div className="absolute inset-0 z-10 grid place-items-center bg-[#0f172a]/45 p-5">
                <div className="grid max-w-sm gap-3 rounded-xl bg-white p-5 text-[#0f172a] shadow-xl">
                  <strong>¿Cerrar LA TIRRA?</strong>
                  <p className="text-sm text-[#475569]">Hay una grabación, transcripción o acción pendiente. Podés seguir trabajando o descartarla.</p>
                  <div className="flex justify-end gap-2">
                    <button className="min-h-11 rounded-lg border border-[#d9e2ef] px-4 font-bold" onClick={() => setConfirmClose(false)} type="button">Seguir</button>
                    <button className="min-h-11 rounded-lg bg-[#b91c1c] px-4 font-bold text-white" onClick={() => { setConfirmClose(false); setOpen(false); }} type="button">Descartar y cerrar</button>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}
    </>,
    document.body,
  );
}

