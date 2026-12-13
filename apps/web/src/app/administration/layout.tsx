import type { ReactNode } from "react";
import { ModulePage } from "@/components/module-page";
import { requireStaffSession } from "@/lib/auth";
import { isLocalAdministrationDemo } from "./local-demo";

export default async function AdministrationLayout({ children }: { children: ReactNode }) {
  if (isLocalAdministrationDemo()) return children;

  const session = await requireStaffSession();
  return (
    <ModulePage
      active="administration"
      description="Centro unificado de control económico y financiero de Starlim."
      session={session}
      title="Administración"
    >
      {children}
    </ModulePage>
  );
}
