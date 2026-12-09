import { redirect } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import { Button, ButtonLink, Card, DataTable, DataTableBody, DataTableCell, DataTableHead, DataTableHeader, DataTableRow, EmptyState, Field, Input, Toolbar } from "@/components/ui";
import { requireStaffSession } from "@/lib/auth";
import { sessionAllows } from "@/lib/route-auth";
import { listInactiveProducts } from "@/lib/catalog-management";
import { reactivatePriceProductAction } from "@/app/prices/actions";

export const dynamic = "force-dynamic";

export default async function InactiveProductsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const session = await requireStaffSession();
  if (!(await sessionAllows(session, [{ resource: "productos", action: "editar" }]))) redirect("/prices");
  const params = await searchParams;
  const result = await listInactiveProducts({ companyId: session.companyId, query: params.q, page: params.page, pageSize: "50" });
  return <ModulePage active="prices" description="Productos ocultos de tienda, portal, pedidos y presupuestos." session={session} title="Productos inactivos">
    <div className="grid gap-4">
      <Toolbar ariaLabel="Buscar productos inactivos"><form action="/prices/inactive" className="flex w-full items-end gap-2"><Field htmlFor="inactive-q" label="Buscar"><Input defaultValue={result.meta.query} id="inactive-q" name="q" placeholder="Nombre, código o categoría" /></Field><Button type="submit">Buscar</Button><ButtonLink href="/prices" variant="outline">Volver a precios</ButtonLink></form></Toolbar>
      <Card className="overflow-hidden"><DataTable tableLabel="Productos inactivos"><DataTableHeader><DataTableRow><DataTableHead>Producto</DataTableHead><DataTableHead>Código</DataTableHead><DataTableHead>Categoría</DataTableHead><DataTableHead align="right">Acción</DataTableHead></DataTableRow></DataTableHeader><DataTableBody>
        {result.data.length ? result.data.map(product => <DataTableRow key={product.id}><DataTableCell>{product.name}</DataTableCell><DataTableCell>{product.code || "-"}</DataTableCell><DataTableCell>{product.category || "-"}</DataTableCell><DataTableCell align="right"><form action={reactivatePriceProductAction}><input name="productId" type="hidden" value={product.id}/><input name="reason" type="hidden" value="Reactivación manual desde Precios"/><Button size="sm" type="submit">Reactivar</Button></form></DataTableCell></DataTableRow>) : <DataTableRow><DataTableCell colSpan={4}><EmptyState title="No hay productos inactivos" description="Los productos que desactives aparecerán acá."/></DataTableCell></DataTableRow>}
      </DataTableBody></DataTable></Card>
    </div>
  </ModulePage>;
}
