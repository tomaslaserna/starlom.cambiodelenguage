export type PwaPlatform = "installed" | "ios-manual" | "browser";

export function detectPwaPlatform(input: {
  userAgent: string;
  standalone: boolean;
  displayModeStandalone: boolean;
}): PwaPlatform {
  if (input.standalone || input.displayModeStandalone) return "installed";
  return /iPad|iPhone|iPod/i.test(input.userAgent) ? "ios-manual" : "browser";
}

export function shouldRegisterServiceWorker(input: {
  isProduction: boolean;
  serviceWorkerSupported: boolean;
}) {
  return input.isProduction && input.serviceWorkerSupported;
}

export function serviceWorkerRegistrationTiming(readyState: DocumentReadyState) {
  return readyState === "complete" ? "now" : "load";
}
