"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { validAdministrationMonth } from "./administration-routes";

export function useAdministrationMonth(fallback: string, local: boolean) {
  const searchParams = useSearchParams();
  const [localMonth, setLocalMonth] = useState<string>();
  const months = searchParams.getAll("month");
  const urlMonth = months.length === 1 ? validAdministrationMonth(months[0]) : undefined;

  function selectMonth(value: string) {
    const month = validAdministrationMonth(value);
    if (!month) return;
    if (local) {
      setLocalMonth(month);
      return;
    }

    const url = new URL(window.location.href);
    const current = url.searchParams.getAll("month");
    if (current.length === 1 && current[0] === month) return;
    url.searchParams.set("month", month);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  return [(local ? localMonth : urlMonth) ?? fallback, selectMonth] as const;
}
