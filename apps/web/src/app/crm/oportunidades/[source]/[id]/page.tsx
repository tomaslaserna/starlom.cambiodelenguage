import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { requireStaffSession } from "@/lib/auth";
import { sellerCandidates } from "@/lib/crm";
import { formatCurrency } from "@/lib/format";
import { ACTIVE_LEAD_STAGES } from "@/lib/leads-domain";
import { QUOTES_READ_PERMISSION, sessionAllows, sessionCanUseCrm } from "@/lib/route-auth";
import { getSalesPipelineDocument } from "@/lib/sales-pipeline";

const STAGE_LABELS: Record<string, string> = {
  nuevo: "Nuevo",
  contactado: "Contactado",
  interesado: "Interesado",
  convertido: "Convertido",
  descartado: "Descartado",
  pendiente: "Pendiente",
  aceptada: "Aceptada",
  rechazada: "Rechazada",
};

export default async function OpportunitySourcePage({
  params,
}: {
  params: Promise<{ source: string; id: string }>;
}) {
  const session = await requireStaffSession();
  if (!(await sessionCanUseCrm(session))) redirect("/");
  const { source, id } = await params;
  const document = await getSalesPipelineDocument(session, source, id);
  if (!document) notFound();

  const isQuote = document.source === "quote";
  const label = isQuote ? "Presupuesto" : "Prospecto";
  const canReadQuotePdf = isQuote && await sessionAllows(session, [QUOTES_READ_PERMISSION]);
  const canManageLead = !isQuote && ACTIVE_LEAD_STAGES.some((stage) => stage === document.stage)
    && sellerCandidates(session).includes(document.seller?.trim().toUpperCase() ?? "");

  return (
    <ModulePage active="crm" description="Documento de origen del embudo comercial" session={session} title={label}>
      <div className="grid gap-5">
        <PageHeader
          title={document.accountName}
          description={document.number ?? label}
          actions={
            <div className="flex flex-wrap gap-2">
              <ButtonLink href="/sales-engine/pipeline" variant="secondary">Volver al embudo</ButtonLink>
              {canReadQuotePdf ? <ButtonLink href={`/api/pdfs/quotes/${encodeURIComponent(id)}`}>Ver PDF</ButtonLink> : null}
              {canManageLead ? <ButtonLink href={`/crm/leads?lead=${encodeURIComponent(id)}`}>Gestionar prospecto</ButtonLink> : null}
            </div>
          }
        />
        <Card className="p-5">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="erp-text-caption text-[color:var(--muted)]">Estado</dt>
              <dd className="erp-text-body font-semibold">{STAGE_LABELS[document.stage] ?? document.stage}</dd>
            </div>
            {document.seller ? (
              <div>
                <dt className="erp-text-caption text-[color:var(--muted)]">Vendedor asignado</dt>
                <dd className="erp-text-body font-semibold">{document.seller}</dd>
              </div>
            ) : null}
            {document.amount !== null ? (
              <div>
                <dt className="erp-text-caption text-[color:var(--muted)]">Importe</dt>
                <dd className="erp-text-body font-semibold tabular-nums">{formatCurrency(document.amount)}</dd>
              </div>
            ) : null}
          </dl>
        </Card>
      </div>
    </ModulePage>
  );
}
