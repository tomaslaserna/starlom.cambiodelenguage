import { ModulePage } from "@/components/module-page";
import { ButtonLink, Card, CardContent, PageHeader, Select, StatCard } from "@/components/ui";
import { requireStaffSession } from "@/lib/auth";
import { formatCurrency } from "@/lib/format";
import { getVendorProfileDashboard, listCommissionSellers } from "@/lib/vendor-profile";
import { VendorCommissionTable } from "./vendor-commission-table";
import { VendorScoreCard } from "./vendor-score-card";

type PageProps = { searchParams: Promise<{ seller?: string }> };

export default async function VendorProfilePage({ searchParams }: PageProps) {
  const session = await requireStaffSession();
  const params = await searchParams;
  const [dashboard, sellers] = await Promise.all([
    getVendorProfileDashboard(session, params.seller),
    listCommissionSellers(session),
  ]);
  const { kpis, commission } = dashboard;
  return (
    <ModulePage active="sales-engine" description="Cartera, resultados y comisiones del vendedor." session={session} title="Motor de ventas">
      <div className="grid gap-5">
        <PageHeader
          eyebrow="Perfil de vendedor"
          title={dashboard.seller.name}
          description="Una vista única para saber qué vendiste, qué podés cerrar y cuánto de tu comisión ya está respaldado por cobros reales."
          actions={<div className="flex flex-wrap gap-2"><ButtonLink href="/sales-engine" variant="secondary">Ver misiones</ButtonLink><ButtonLink href="/quotes/new">Nuevo presupuesto</ButtonLink></div>}
        />
        {dashboard.canSelectSeller ? (
          <form className="max-w-sm rounded-xl border border-slate-200 bg-white p-4" method="get">
            <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-slate-500" htmlFor="seller">Vendedor</label>
            <Select defaultValue={dashboard.seller.id} id="seller" name="seller">
              {sellers.map((seller) => <option key={seller.id} value={seller.id}>{seller.name}</option>)}
            </Select>
            <button className="mt-3 text-sm font-bold text-blue-700" type="submit">Ver perfil</button>
          </form>
        ) : null}

        <Card className="overflow-hidden border-blue-200 bg-gradient-to-br from-blue-700 to-blue-900 text-white">
          <CardContent className="grid gap-4 p-6 sm:grid-cols-[1fr_auto] sm:items-end">
            <div><span className="text-xs font-bold uppercase tracking-[0.18em] text-blue-100">Comisión cobrable</span><strong className="mt-2 block text-3xl font-black sm:text-4xl">{formatCurrency(commission.available)} <span className="text-xl font-semibold text-blue-200">/ {formatCurrency(commission.total)}</span></strong><p className="mt-2 text-sm text-blue-100">El primer importe ya está respaldado por cobros. El segundo es la comisión total generada por ventas vigentes.</p></div>
            <div className="grid grid-cols-2 gap-3 text-right text-sm"><div><span className="block text-blue-200">Generada este mes</span><strong>{formatCurrency(commission.generatedThisMonth)}</strong></div><div><span className="block text-blue-200">Cobrable este mes</span><strong>{formatCurrency(commission.releasedThisMonth)}</strong></div></div>
          </CardContent>
        </Card>

        <VendorScoreCard score={dashboard.score} scoreHistory={dashboard.scoreHistory} scoreDrivers={dashboard.scoreDrivers} />

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Clientes cerrados" value={kpis.closedClientsThisMonth} detail="Altas y recuperados del mes" tone="success" />
          <StatCard label="Ventas del mes" value={formatCurrency(kpis.monthSales)} detail={`${kpis.monthSalesCount} operaciones entregadas`} tone="accent" />
          <StatCard label="Clientes propios" value={kpis.ownClients} detail="Originados por el vendedor" />
          <StatCard label="Clientes asignados" value={kpis.assignedClients} detail="Cartera actualmente a cargo" />
          <StatCard label="Clientes a recomprar" value={kpis.customersToRepurchase} detail="En ventana de contacto o riesgo" tone={kpis.customersToRepurchase ? "warning" : "success"} />
          <StatCard label="Clientes a cerrar" value={kpis.assignedCustomersToClose} detail="Con oportunidad vigente asignada" tone="accent" />
          <StatCard label="Presupuestos vigentes" value={kpis.activeQuotes} detail="Todavía tienen oportunidad de cierre" />
          <StatCard label="Ventas sin identificar" value={dashboard.unresolvedSales} detail="Pendientes de asignar vendedor" tone={dashboard.unresolvedSales ? "danger" : "success"} />
        </div>

        <Card><CardContent className="grid gap-4 p-5"><div><h2 className="text-lg font-black text-slate-900">Detalle de comisiones</h2><p className="text-sm text-slate-500">Cada fila explica qué venta generó la comisión y cuánto ya se liberó por cobros.</p></div><VendorCommissionTable rows={dashboard.commissionEntries} /></CardContent></Card>
      </div>
    </ModulePage>
  );
}
