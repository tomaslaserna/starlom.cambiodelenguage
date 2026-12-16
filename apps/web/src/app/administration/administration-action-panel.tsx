"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function AdministrationActionPanel({
  children,
  description,
  onClose,
  open,
  size = "default",
  title,
}: {
  children: ReactNode;
  description?: string;
  onClose: () => void;
  open: boolean;
  size?: "default" | "large";
  title: string;
}) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  return (
    <div className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center sm:p-4" hidden={!open}>
      <button
        aria-label="Cerrar panel"
        className="absolute inset-0 cursor-default bg-slate-950/40 backdrop-blur-[2px]"
        onClick={onClose}
        type="button"
      />
      <section
        aria-describedby={description ? `${id}-description` : undefined}
        aria-labelledby={`${id}-title`}
        aria-modal="true"
        className={`relative z-10 flex max-h-[100dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white text-slate-950 shadow-2xl outline-none sm:rounded-2xl ${size === "large" ? "sm:h-[min(860px,calc(100dvh-16px))] sm:max-h-[calc(100dvh-16px)] sm:max-w-5xl" : "sm:max-h-[94dvh] sm:max-w-3xl"}`}
        data-panel-size={size}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
            return;
          }
          if (event.key !== "Tab") return;
          const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
          ) ?? []).filter((element) => element.getClientRects().length > 0);
          const first = focusable[0];
          const last = focusable.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
        ref={panel}
        role="dialog"
        tabIndex={-1}
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-4 py-4 sm:px-6">
          <div>
            <h2 className="text-xl font-black tracking-[-0.02em]" id={`${id}-title`}>{title}</h2>
            {description ? <p className="mt-1 text-sm text-slate-500" id={`${id}-description`}>{description}</p> : null}
          </div>
          <button
            aria-label="Cerrar panel"
            className="grid size-10 shrink-0 place-items-center rounded-lg text-xl text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </header>
        <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-4 [-webkit-overflow-scrolling:touch] sm:p-6">
          {children}
        </div>
      </section>
    </div>
  );
}
