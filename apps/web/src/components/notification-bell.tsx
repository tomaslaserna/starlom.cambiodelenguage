"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { lockNotificationBackgroundScroll } from "@/components/notification-scroll-lock";
import { AppIcon, cn } from "@/components/ui";
import { usePushNotificationSettings } from "@/components/push-notification-settings";
import { useVisibilityAwarePolling } from "@/components/use-visibility-aware-polling";
import {
  type OperationalNotification,
  type OperationalNotificationSnapshot,
} from "@/lib/operational-notifications";

type NotificationBellState = {
  pushSettings: ReactNode;
  requestSettings: () => void;
  snapshot: OperationalNotificationSnapshot;
  employeeKey: string;
};

const NotificationBellContext = createContext<NotificationBellState | null>(null);
const POLL_INTERVAL_MS = 60_000;
const REMINDER_INTERVAL_MS = 60_000;

export function NotificationBellProvider({ initialSnapshot, employeeKey, children }: {
  initialSnapshot: OperationalNotificationSnapshot;
  employeeKey: string;
  children: ReactNode;
}) {
  const [refresh, setRefresh] = useState<{
    initial: OperationalNotificationSnapshot;
    result: OperationalNotificationSnapshot;
  } | null>(null);
  // Both responsive headers are mounted. Only one may check or repair this device.
  const [settingsRequested, setSettingsRequested] = useState(false);
  const pushSettings = usePushNotificationSettings(settingsRequested);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  useVisibilityAwarePolling(async () => {
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await fetch("/api/notifications", { cache: "no-store", signal: controller.signal });
      if (!response.ok) return;
      const payload = await response.json() as { ok: boolean; data?: OperationalNotificationSnapshot };
      if (!controller.signal.aborted && payload.ok && payload.data) {
        setRefresh({ initial: initialSnapshot, result: payload.data });
      }
    } catch {
      // Keep the current snapshot when the connection is unavailable.
    }
  }, { intervalMs: POLL_INTERVAL_MS, runImmediately: false, refreshOnFocus: true });

  // A server refresh may arrive while a poll for the previous page is in flight.
  const snapshot = refresh?.initial === initialSnapshot ? refresh.result : initialSnapshot;
  return (
    <NotificationBellContext.Provider value={{ snapshot, employeeKey, pushSettings, requestSettings: () => setSettingsRequested(true) }}>
      {children}
    </NotificationBellContext.Provider>
  );
}

function notificationTone(priority: OperationalNotification["priority"]) {
  if (priority === "urgent") return "border-l-[#dc2626] bg-[#fff7f7]";
  if (priority === "high") return "border-l-[#f59e0b] bg-[#fffbeb]";
  return "border-l-[#2563eb] bg-white";
}

function categoryLabel(category: OperationalNotification["category"]) {
  const labels: Record<OperationalNotification["category"], string> = {
    missions: "Motor de ventas",
    collections: "Cobranza",
    deliveries: "Entrega",
    fiscal: "Fiscal",
    purchases: "Compras",
    tasks: "Recordatorio",
  };
  return labels[category];
}

// A short original metallic chime. A single context is shared by both header layouts.
let bellAudio: AudioContext | undefined;
const chimes = {
  bell: [[780, .075, .65, 0], [1564, .028, .43, 0], [2075, .015, .26, 0]],
  overdue: [[330, .09, .48, 0], [660, .035, .32, 0], [294, .065, .48, .22]],
  mission: [[659, .07, .24, 0], [988, .07, .4, .14]],
  sale: [[1320, .06, .16, 0], [2790, .018, .12, 0], [1760, .06, .38, .10], [3520, .018, .22, .10]],
};
function playChime(context: AudioContext, kind: keyof typeof chimes) {
  for (const [hz, gain, decay, offset] of chimes[kind]) {
    const start = context.currentTime + offset;
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = hz;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(gain, start + 0.009);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    tone.connect(volume).connect(context.destination);
    tone.onended = () => { tone.disconnect(); volume.disconnect(); };
    tone.start(start);
    tone.stop(start + decay);
  }
}

export function NotificationBell({ compact = false }: { compact?: boolean }) {
  const state = useContext(NotificationBellContext);
  if (!state) throw new Error("NotificationBell requires NotificationBellProvider");
  const { snapshot, employeeKey } = state;
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const storageKey = "starlim:bell:" + employeeKey;
  useEffect(() => {
    const sync = () => {
      try { setMuted(localStorage.getItem(storageKey + ":mute") === "1"); } catch { /* Storage is optional. */ }
    };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener("starlim-bell-preference", sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("starlim-bell-preference", sync);
    };
  }, [storageKey]);

  useEffect(() => {
    if (!panelOpen) return;
    return lockNotificationBackgroundScroll(document);
  }, [panelOpen]);

  useEffect(() => {
    const panel = detailsRef.current;
    if (!panel) return;
    const tokens = snapshot.items.map(item => JSON.stringify([item.id, item.title, item.count]));
    let reminder: number | undefined;
    function notify() {
      window.clearTimeout(reminder);
      if (!panel?.getClientRects().length || document.visibilityState !== "visible" || !document.hasFocus()) return;
      try {
        const cookieName = "starlim-sound-" + employeeKey.replace(":", "-");
        const cue = document.cookie.split("; ").find(part => part.startsWith(cookieName + "="))?.split("=")[1];
        const silent = muted || localStorage.getItem(storageKey + ":mute") === "1";
        let played = false;
        if ((cue === "sale" || cue === "mission") && (silent || bellAudio?.state === "running")) {
          document.cookie = cookieName + "=; Path=/; Max-Age=0; SameSite=Lax";
          if (!silent && bellAudio) { playChime(bellAudio, cue); played = true; }
        }
        const key = storageKey + ":read";
        const read: string[] = JSON.parse(localStorage.getItem(key) || "[]");
        if (panel.open) {
          localStorage.setItem(key, JSON.stringify(tokens));
          return;
        }
        const unread = snapshot.items.filter((_, i) => !read.includes(tokens[i]));
        if (!unread.length || silent || bellAudio?.state !== "running") return;
        const lastKey = storageKey + ":last-ring";
        const remaining = Number(localStorage.getItem(lastKey) || 0) + REMINDER_INTERVAL_MS - Date.now();
        if (remaining > 0) {
          reminder = window.setTimeout(notify, remaining);
          return;
        }
        if (!played) playChime(bellAudio, unread.some(item => item.overdue) ? "overdue" : "bell");
        localStorage.setItem(lastKey, String(Date.now()));
        reminder = window.setTimeout(notify, REMINDER_INTERVAL_MS);
      } catch { /* Visual notifications remain available. */ }
    }
    let active = true;
    function enableAudio() {
      if (!panel?.getClientRects().length || muted || typeof AudioContext === "undefined") return;
      try {
        bellAudio ??= new AudioContext();
        if (bellAudio.state === "running") notify();
        else void bellAudio.resume().then(() => { if (active) notify(); }).catch(() => {});
      } catch { /* The browser can restrict audio. */ }
    }
    notify();
    window.addEventListener("click", enableAudio);
    window.addEventListener("keydown", enableAudio);
    window.addEventListener("focus", notify);
    document.addEventListener("visibilitychange", notify);
    panel.addEventListener("toggle", notify);
    return () => {
      active = false;
      window.clearTimeout(reminder);
      document.removeEventListener("visibilitychange", notify);
      window.removeEventListener("click", enableAudio);
      window.removeEventListener("keydown", enableAudio);
      window.removeEventListener("focus", notify);
      panel.removeEventListener("toggle", notify);
    };
  }, [snapshot, employeeKey, storageKey, muted]);

  const badge = snapshot.pendingCount > 99 ? "99+" : String(snapshot.pendingCount);
  return (
    <details
      className="group relative"
      onToggle={(event) => {
        setPanelOpen(event.currentTarget.open);
        if (event.currentTarget.open) state.requestSettings();
      }}
      ref={detailsRef}
    >
      <summary
        aria-label={`Notificaciones: ${snapshot.pendingCount} pendientes`}
        className={cn(
          "relative flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-[9px] border shadow-[var(--shadow-xs)] transition-colors marker:hidden [&::-webkit-details-marker]:hidden",
          compact
            ? "border-white/25 bg-white/12 text-white hover:bg-white/20"
            : "border-[#d9e2ef] bg-[#f8fafc] text-[#334155] hover:border-[#93b4e7] hover:bg-[#eef5ff] hover:text-[#075ac7]",
        )}
      >
        <span className="sr-only">Abrir centro de notificaciones</span>
        <AppIcon className={cn("h-[19px] w-[19px]", snapshot.pendingCount > 0 && "notification-bell-pending")} name="bell" />
        {snapshot.pendingCount > 0 ? (
          <span className="absolute -right-1.5 -top-1.5 min-w-[1.25rem] rounded-full border-2 border-white bg-[#dc2626] px-1 py-0.5 text-center text-[10px] font-black leading-none text-white">
            {badge}
          </span>
        ) : null}
      </summary>
      {panelOpen ? (
        <button
          aria-label="Cerrar centro de notificaciones"
          className="fixed inset-0 z-40 bg-slate-950/15 sm:hidden"
          onClick={() => { if (detailsRef.current) detailsRef.current.open = false; }}
          type="button"
        />
      ) : null}
      <div className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 right-3 top-[4.5rem] z-50 grid min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-2xl border border-[#d9e2ef] bg-white text-[#0f172a] shadow-[0_24px_70px_rgba(15,23,42,0.22)] sm:absolute sm:bottom-auto sm:left-auto sm:right-0 sm:top-[calc(100%+0.65rem)] sm:max-h-[min(72vh,620px)] sm:w-[430px]">
        <div className="flex items-start justify-between gap-3 border-b border-[#e2e8f0] bg-[linear-gradient(135deg,#f8fbff,#eef5ff)] px-4 py-3.5">
          <div>
            <h2 className="text-sm font-black">Centro de notificaciones</h2>
            <p className="mt-0.5 text-xs font-medium text-[#64748b]">Prioridades de hoy y próximos vencimientos.</p>
          </div>
          <div className={cn("rounded-full px-2.5 py-1 text-xs font-black", snapshot.urgentCount > 0 ? "bg-[#fee2e2] text-[#b91c1c]" : "bg-[#dcfce7] text-[#166534]") }>
            {snapshot.urgentCount > 0 ? `${snapshot.urgentCount} urgentes` : "Al dia"}
          </div>
        </div>
        <div className="min-h-0 touch-pan-y overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch]">
          <div className="p-2">
            {snapshot.items.length > 0 ? snapshot.items.map((item) => (
              <Link
                className={cn("mb-2 block rounded-xl border border-[#e2e8f0] border-l-4 p-3 transition hover:-translate-y-px hover:border-[#93b4e7] hover:shadow-sm", notificationTone(item.priority))}
                href={item.href}
                key={item.id}
                onClick={() => { if (detailsRef.current) detailsRef.current.open = false; }}
              >
                <div className="flex items-start justify-between gap-3">
                  <strong className="text-sm leading-snug">{item.title}</strong>
                  <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#64748b]">{categoryLabel(item.category)}</span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-[#64748b]">{item.detail}</p>
              </Link>
            )) : (
              <div className="grid place-items-center px-6 py-10 text-center">
                <div className="grid h-11 w-11 place-items-center rounded-full bg-[#dcfce7] text-[#15803d]"><AppIcon name="bell" /></div>
                <strong className="mt-3 text-sm">No hay pendientes importantes</strong>
                <p className="mt-1 text-xs text-[#64748b]">La campana se actualizara cuando aparezca una accion nueva.</p>
              </div>
            )}
          </div>
          <div className="space-y-2 border-t border-[#e2e8f0] px-4 py-2.5 text-center text-[11px] font-medium text-[#64748b]">
            {state.pushSettings}
            <button type="button" aria-pressed={!muted} onClick={() => {
              setMuted(!muted);
              try {
                localStorage.setItem(storageKey + ":mute", muted ? "0" : "1");
                window.dispatchEvent(new Event("starlim-bell-preference"));
              } catch { /* Keep the preference for this page. */ }
            }} className="rounded px-2 py-1 hover:bg-slate-100">
              {muted ? "Sonido silenciado · Activar" : "Sonido activo · Silenciar"}
            </button>
          </div>
        </div>
      </div>
    </details>
  );
}
