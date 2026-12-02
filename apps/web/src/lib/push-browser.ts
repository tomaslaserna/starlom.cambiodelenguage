import type { PwaPlatform } from "@/lib/pwa-platform";

export type PushAvailability = "available" | "install-required" | "unsupported";

export function pushAvailability(input: {
  platform: PwaPlatform;
  serviceWorker: boolean;
  pushManager: boolean;
  notifications: boolean;
}): PushAvailability {
  if (input.platform === "ios-manual") return "install-required";
  if (!input.serviceWorker || !input.pushManager || !input.notifications) return "unsupported";
  return "available";
}

export function urlBase64ToUint8Array(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replaceAll("-", "+").replaceAll("_", "/");
  const decoded = atob(base64);
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

