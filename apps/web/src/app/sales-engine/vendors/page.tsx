import { redirect } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import { normalizeRole, requireStaffSession } from "@/lib/auth";
import { sessionCanUseCrm } from "@/lib/route-auth";
import { getSalesRaceSnapshot } from "@/lib/sales-race";
import { SalesRaceLive } from "./sales-race-live";

type PageProps = { searchParams: Promise<{ period?: string }> };

export default async function SalesRacePage({ searchParams }: PageProps) {
  const session = await requireStaffSession();
  if (!(await sessionCanUseCrm(session))) redirect("/");
  const { period } = await searchParams;
  const snapshot = await getSalesRaceSnapshot(session.companyId, period);

  return (
    <ModulePage active="sales-engine" description="Carrera mensual de ventas entregadas." session={session} title="Motor de ventas">
      <SalesRaceLive initialSnapshot={snapshot} canEditGoal={normalizeRole(session.role) === "administrador"} />
    </ModulePage>
  );
}
