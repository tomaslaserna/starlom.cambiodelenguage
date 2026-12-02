"use client";

import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from "react";
import { detectPwaPlatform, serviceWorkerRegistrationTiming, shouldRegisterServiceWorker, type PwaPlatform } from "@/lib/pwa-platform";

type InstallChoice = { outcome: "accepted" | "dismissed"; platform: string };
type DeferredInstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<InstallChoice>;
};

type PwaContextValue = {
  canInstall: boolean;
  install: () => Promise<void>;
  platform: PwaPlatform;
  updateReady: boolean;
};

const PwaContext = createContext<PwaContextValue>({
  canInstall: false,
  install: async () => undefined,
  platform: "browser",
  updateReady: false,
});

export function usePwaLifecycle() {
  return useContext(PwaContext);
}

export function PwaLifecycle({ children }: PropsWithChildren) {
  const [prompt, setPrompt] = useState<DeferredInstallPrompt | null>(null);
  const [platform, setPlatform] = useState<PwaPlatform>("browser");
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const platformFrame = window.requestAnimationFrame(() => {
      setPlatform(detectPwaPlatform({
        userAgent: navigator.userAgent,
        standalone: Boolean((navigator as Navigator & { standalone?: boolean }).standalone),
        displayModeStandalone: standalone.matches,
      }));
    });

    const capturePrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as DeferredInstallPrompt);
    };
    const markInstalled = () => {
      setPrompt(null);
      setPlatform("installed");
    };
    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", markInstalled);

    if (shouldRegisterServiceWorker({
      isProduction: process.env.NODE_ENV === "production",
      serviceWorkerSupported: "serviceWorker" in navigator,
    })) {
      const register = () => {
        void navigator.serviceWorker.register("/sw.js").then((registration) => {
          if (registration.waiting) setUpdateReady(true);
          registration.addEventListener("updatefound", () => {
            const worker = registration.installing;
            worker?.addEventListener("statechange", () => {
              if (worker.state === "installed" && navigator.serviceWorker.controller) setUpdateReady(true);
            });
          });
        }).catch(() => undefined);
      };
      const registerOnLoad = serviceWorkerRegistrationTiming(document.readyState) === "load";
      if (registerOnLoad) window.addEventListener("load", register, { once: true });
      else register();
      return () => {
        window.cancelAnimationFrame(platformFrame);
        if (registerOnLoad) window.removeEventListener("load", register);
        window.removeEventListener("beforeinstallprompt", capturePrompt);
        window.removeEventListener("appinstalled", markInstalled);
      };
    }

    return () => {
      window.cancelAnimationFrame(platformFrame);
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", markInstalled);
    };
  }, []);

  const value = useMemo<PwaContextValue>(() => ({
    canInstall: Boolean(prompt) && platform !== "installed",
    platform,
    updateReady,
    install: async () => {
      if (!prompt) return;
      await prompt.prompt();
      await prompt.userChoice;
      setPrompt(null);
    },
  }), [platform, prompt, updateReady]);

  return (
    <PwaContext.Provider value={value}>
      {children}
      {updateReady ? (
        <div className="pwa-update-notice" role="status">
          Nueva versión disponible. Cerrá y volvé a abrir la aplicación cuando termines tu tarea.
        </div>
      ) : null}
    </PwaContext.Provider>
  );
}
