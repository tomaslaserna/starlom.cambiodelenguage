import { redirect } from "next/navigation";
import { administrationPaths, validAdministrationMonth, type AdministrationSearchParams } from "./administration-routes";
import { LegacyAdministrationWorkspace } from "./legacy-workspace";

const legacyViews = {
  control: administrationPaths.overview,
  equity: administrationPaths.overview,
  results: administrationPaths.results,
  treasury: administrationPaths.treasury,
  obligations: administrationPaths.obligations,
};

export default async function AdministrationPage({ searchParams }: { searchParams: Promise<AdministrationSearchParams> }) {
  const params = await searchParams;
  const { view } = params;

  if (typeof view === "string" && Object.hasOwn(legacyViews, view)) {
    const month = validAdministrationMonth(params.month ?? params.period);
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    if (typeof params.notice === "string") query.set("notice", params.notice);
    const href = legacyViews[view as keyof typeof legacyViews];
    redirect(query.size ? `${href}?${query}` : href);
  }

  return LegacyAdministrationWorkspace({ params, view: "overview" });
}
