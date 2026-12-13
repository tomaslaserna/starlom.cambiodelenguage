import type { AdministrationSearchParams } from "../administration-routes";
import { LegacyAdministrationWorkspace } from "../legacy-workspace";

export default async function AdministrationResultsPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  return LegacyAdministrationWorkspace({ params: await searchParams, view: "results" });
}
