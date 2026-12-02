"use client";

import { usePwaLifecycle } from "@/components/pwa-lifecycle";
import { Button, cn } from "@/components/ui";

export function PwaInstallCard({ className }: { className?: string }) {
  const { canInstall, install, platform } = usePwaLifecycle();
  if (platform === "installed") return null;

  if (platform === "ios-manual") {
    return (
      <aside className={cn("pwa-install-card", className)}>
        <strong>Instalá Starlim en este iPhone</strong>
        <span>Tocá Compartir y después “Agregar a pantalla de inicio”.</span>
      </aside>
    );
  }

  if (!canInstall) return null;
  return (
    <aside className={cn("pwa-install-card", className)}>
      <span><strong>Starlim en tu celular</strong><small>Accedé como una aplicación, sin abrir el navegador.</small></span>
      <Button onClick={() => void install()} type="button">Instalar</Button>
    </aside>
  );
}
