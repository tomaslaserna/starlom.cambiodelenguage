import { Card, CardContent, CardHeader, CardTitle, StatusBadge } from "@/components/ui";
import type { TreasuryTaxPosition } from "@/lib/treasury-tax-position";

function ars(value: number) {
  return new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 2 }).format(value);
}

function Metric({ label, value, note, tone = "default" }: {
  label: string; value: number | null; note: string; tone?: "default" | "warning" | "positive";
}) {
  const color = tone === "warning" ? "text-amber-700" : tone === "positive" ? "text-emerald-700" : "text-[color:var(--foreground)]";
  return <div className="rounded-xl border border-[color:var(--border)] bg-[color:var(--background)] p-4">
    <p className="text-xs font-bold uppercase tracking-wide text-[color:var(--muted)]">{label}</p>
    <strong className={`mt-2 block text-xl tabular-nums ${color}`}>{value === null ? "No disponible" : ars(value)}</strong>
    <p className="mt-1 text-xs text-[color:var(--muted)]">{note}</p>
  </div>;
}

export function TaxPositionCard({ position, availableArs, partialBalance }: {
  position: TreasuryTaxPosition;
  availableArs: number;
  partialBalance: boolean;
}) {
  const afterReserve = availableArs - position.totalPendingReserve;
  return <Card>
    <CardHeader>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><CardTitle>Posición fiscal de caja</CardTitle><p className="mt-1 text-xs text-[color:var(--muted)]">Separación entre lo devengado, lo ya retenido/debitado y la reserva todavía pendiente.</p></div>
        <StatusBadge tone="warning">Estimación operativa</StatusBadge>
      </div>
    </CardHeader>
    <CardContent className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="IVA devengado" value={position.vat.accrued} note={!position.vat.available ? "Información fiscal incompleta; no se presume un saldo cero." : position.vat.creditBalance > 0 ? `Saldo técnico a favor: ${ars(position.vat.creditBalance)}` : "Débito fiscal menos crédito fiscal y notas."} tone={(position.vat.accrued ?? 0) > 0 ? "warning" : "positive"} />
        <Metric label="SIRCREB estimado" value={position.sircreb.estimated} note={`Retenido/debitado identificado: ${ars(position.sircreb.actual)}`} />
        <Metric label="Impuesto bancario" value={position.bankTax.estimated} note={`Retenido/debitado identificado: ${ars(position.bankTax.actual)}`} />
        <Metric label="Reserva pendiente" value={position.totalPendingReserve} note="IVA a pagar más deducciones estimadas aún no registradas." tone="warning" />
      </div>
      <div className="grid gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950 lg:grid-cols-[1fr_auto] lg:items-center">
        <div><strong>Caja operativa después de reserva</strong><p className="mt-1 text-xs">{partialBalance ? "Cálculo parcial: hay cuentas ARS sin saldo inicial conciliado. " : ""}SIRCREB se muestra como pago a cuenta y no vuelve a cargarse como gasto.</p></div>
        <strong className={`text-xl tabular-nums ${afterReserve < 0 ? "text-red-700" : "text-blue-950"}`}>{ars(afterReserve)}</strong>
      </div>
      <details className="rounded-xl border border-[color:var(--border)] p-3 text-sm">
        <summary className="cursor-pointer font-bold">Cómo se calculó</summary>
        <div className="mt-3 grid gap-2 text-xs text-[color:var(--muted)] sm:grid-cols-2">
          <p>SIRCREB: {position.assumptions.sircrebRate}% sobre cobros de clientes ingresados en cuentas bancarias ARS.</p>
          <p>Ley 25.413: {position.assumptions.bankCreditRate}% sobre créditos y {position.assumptions.bankDebitRate}% sobre débitos bancarios ARS.</p>
          <p>Se excluyen transferencias entre cuentas y débitos impositivos ya identificados.</p>
          <p>Es previsión de tesorería, no reemplaza la liquidación fiscal ni la conciliación bancaria.</p>
        </div>
      </details>
    </CardContent>
  </Card>;
}
