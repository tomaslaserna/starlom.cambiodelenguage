"use client";

import { useCallback, useEffect, useState } from "react";
import { usePwaLifecycle } from "@/components/pwa-lifecycle";
import { cn } from "@/components/ui";
import { pushAvailability, urlBase64ToUint8Array, type PushAvailability } from "@/lib/push-browser";
import { repairPushSubscription } from "@/lib/push-subscription-repair";

type Preferences = { collections: boolean; sales: boolean; calendar: boolean };
type StatusPayload = {
  ok: boolean;
  publicKey: string;
  subscriptions: Array<{ endpoint: string; collections: boolean; sales: boolean; calendar: boolean }>;
};

const DEFAULT_PREFERENCES: Preferences = { collections: true, sales: true, calendar: true };
const PUSH_DISABLED_KEY = "starlim:push-disabled-on-device";

function browserAvailability(platform: ReturnType<typeof usePwaLifecycle>["platform"]): PushAvailability {
  return pushAvailability({
    platform,
    serviceWorker: typeof navigator !== "undefined" && "serviceWorker" in navigator,
    pushManager: typeof window !== "undefined" && "PushManager" in window,
    notifications: typeof window !== "undefined" && "Notification" in window,
  });
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

async function api(method: string, body?: unknown, path = "/api/push/subscriptions") {
  const response = await fetch(path, {
    method,
    cache: "no-store",
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error || "No se pudo actualizar las notificaciones");
  return payload;
}

export function usePushNotificationSettings(requested: boolean) {
  const { platform } = usePwaLifecycle();
  const availability: PushAvailability = browserAvailability(platform);
  const [enabled, setEnabled] = useState(false);
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [publicKey, setPublicKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const permissionDenied = typeof Notification !== "undefined" && Notification.permission === "denied";

  const refresh = useCallback(async () => {
    if (availability !== "available") return;
    try {
      const [subscription, response] = await Promise.all([
        currentSubscription(),
        fetch("/api/push/subscriptions", { cache: "no-store" }),
      ]);
      if (!response.ok) return;
      const payload = await response.json() as StatusPayload;
      setPublicKey(payload.publicKey);
      const savedPreferences = payload.subscriptions[0]
        ? {
            collections: payload.subscriptions[0].collections,
            sales: payload.subscriptions[0].sales,
            calendar: payload.subscriptions[0].calendar,
          }
        : DEFAULT_PREFERENCES;
      const result = await repairPushSubscription({
        permission: Notification.permission,
        autoRepairAllowed: window.localStorage.getItem(PUSH_DISABLED_KEY) !== "1",
        publicKey: payload.publicKey,
        registeredEndpoints: payload.subscriptions.map((item) => item.endpoint),
        current: subscription,
        subscribe: async (key) => {
          const registration = await navigator.serviceWorker.ready;
          return registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(key),
          });
        },
        save: async (device) => {
          const json = device.toJSON();
          await api("POST", { endpoint: device.endpoint, keys: json.keys, preferences: savedPreferences });
        },
      });
      const current = result.subscription
        ? payload.subscriptions.find((item) => item.endpoint === result.subscription?.endpoint)
        : undefined;
      setEnabled(Boolean(result.subscription && (current || result.repaired)));
      setPreferences(current
        ? { collections: current.collections, sales: current.sales, calendar: current.calendar }
        : savedPreferences);
      if (result.repaired) setMessage("Suscripción reparada automáticamente en este dispositivo.");
    } catch {
      setEnabled(false);
      setMessage(Notification.permission === "granted"
        ? "El permiso sigue activo, pero no pudimos reparar la suscripción. Tocá Activar para reintentar."
        : "No pudimos consultar las notificaciones en este dispositivo.");
    }
  }, [availability]);

  // Keep automatic repairs for opted-in devices. Otherwise wait for the bell.
  const shouldRefresh = availability === "available" &&
    (requested || (typeof Notification !== "undefined" && Notification.permission === "granted"));
  useEffect(() => {
    if (!shouldRefresh) return;
    const timeout = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timeout);
  }, [refresh, shouldRefresh]);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setMessage("El permiso fue rechazado en este dispositivo. Habilitalo desde la configuración del navegador o del teléfono.");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const json = subscription.toJSON();
      await api("POST", {
        endpoint: subscription.endpoint,
        keys: json.keys,
        preferences,
      });
      window.localStorage.removeItem(PUSH_DISABLED_KEY);
      setEnabled(true);
      setMessage("Notificaciones activadas en este dispositivo.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudieron activar las notificaciones.");
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage("");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await api("DELETE", { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      window.localStorage.setItem(PUSH_DISABLED_KEY, "1");
      setEnabled(false);
      setMessage("Notificaciones desactivadas en este dispositivo.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudieron desactivar las notificaciones.");
    } finally {
      setBusy(false);
    }
  }

  async function changePreference(key: keyof Preferences, checked: boolean) {
    const next = { ...preferences, [key]: checked };
    if (!next.collections && !next.sales && !next.calendar) {
      setMessage("Dejá activa al menos una categoría o desactivá las notificaciones.");
      return;
    }
    setPreferences(next);
    const subscription = await currentSubscription();
    if (!subscription) return;
    try {
      await api("PATCH", { endpoint: subscription.endpoint, ...next });
      setMessage("Preferencias guardadas.");
    } catch (error) {
      setPreferences(preferences);
      setMessage(error instanceof Error ? error.message : "No se pudieron guardar las preferencias.");
    }
  }

  async function testNotification() {
    setBusy(true);
    setMessage("");
    try {
      const subscription = await currentSubscription();
      if (!subscription) throw new Error("Este dispositivo ya no está registrado. Volvé a activar las notificaciones.");
      await api("POST", { endpoint: subscription.endpoint }, "/api/push/test");
      setMessage("Prueba enviada. Deberías verla en unos segundos.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo enviar la notificación de prueba.");
    } finally {
      setBusy(false);
    }
  }

  if (availability === "install-required") {
    return <p className="px-2 py-1 text-xs leading-relaxed text-[#64748b]">En iPhone, agregá Starlim a la pantalla de inicio para activar notificaciones.</p>;
  }
  if (availability === "unsupported") {
    return <p className="px-2 py-1 text-xs leading-relaxed text-[#64748b]">Este navegador no admite notificaciones móviles de Starlim.</p>;
  }

  if (permissionDenied) {
    return <p className="px-2 py-1 text-xs leading-relaxed text-[#b42318]">Este dispositivo no recibe notificaciones porque el permiso está bloqueado. Habilitalo desde la configuración del navegador o del teléfono y volvé a abrir Starlim.</p>;
  }

  return (
    <div className="space-y-2 text-left">
      <p className={cn("px-1 text-[11px] font-bold leading-relaxed", enabled ? "text-[#067647]" : "text-[#64748b]")}>
        {enabled ? "Notificaciones activas en este dispositivo" : "Este dispositivo no recibe notificaciones"}
      </p>
      {!enabled ? (
        <p className="px-1 text-[11px] leading-relaxed text-[#64748b]">
          Cada celular o computadora se activa por separado. Para habilitar otro teléfono, abrí Starlim allí con el usuario correspondiente.
        </p>
      ) : null}
      <button
        className="w-full rounded-lg border border-[#bfd2ee] bg-white px-3 py-2 text-xs font-bold text-[#075ac7] hover:bg-[#eef5ff] disabled:cursor-wait disabled:opacity-60"
        disabled={busy || (!enabled && !publicKey)}
        onClick={() => void (enabled ? disable() : enable())}
        type="button"
      >
        {busy ? "Actualizando…" : enabled ? "Desactivar en este dispositivo" : "Activar en este dispositivo"}
      </button>
      {enabled ? (
        <>
          <button className="w-full rounded-lg border border-[#bfd2ee] bg-[#eef5ff] px-3 py-2 text-xs font-bold text-[#075ac7] disabled:cursor-wait disabled:opacity-60"
            disabled={busy} onClick={() => void testNotification()} type="button">Probar notificación</button>
          <div className="flex flex-wrap gap-3 px-1 text-xs font-semibold text-[#475569]">
            <label className="flex items-center gap-1.5">
              <input checked={preferences.collections} onChange={(event) => void changePreference("collections", event.target.checked)} type="checkbox" /> Cobros
            </label>
            <label className="flex items-center gap-1.5">
              <input checked={preferences.sales} onChange={(event) => void changePreference("sales", event.target.checked)} type="checkbox" /> Seguimientos
            </label>
            <label className="flex items-center gap-1.5">
              <input checked={preferences.calendar} onChange={(event) => void changePreference("calendar", event.target.checked)} type="checkbox" /> Calendario
            </label>
          </div>
        </>
      ) : null}
      {message ? <p aria-live="polite" className="px-1 text-[11px] leading-relaxed text-[#64748b]">{message}</p> : null}
    </div>
  );
}

