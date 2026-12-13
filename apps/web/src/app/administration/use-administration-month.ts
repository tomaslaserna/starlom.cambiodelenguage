"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { validCostMonth } from "@/lib/cost-month";

function replaceUrlMonth(month: string) {
  const url = new URL(window.location.href);
  const current = url.searchParams.getAll("month");
  if (current.length === 1 && current[0] === month) return;
  url.searchParams.set("month", month);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

export function useAdministrationMonth(
  fallback: string,
  local: boolean,
  validateMonth = validCostMonth,
) {
  const searchParams = useSearchParams();
  const [localMonth, setLocalMonth] = useState<string>();
  const months = searchParams.getAll("month");
  const urlMonth = months.length === 1 ? validateMonth(months[0]) : undefined;
  const fallbackMonth = validateMonth(fallback);

  useEffect(() => {
    if (!local && months.length && !urlMonth && fallbackMonth) replaceUrlMonth(fallbackMonth);
  }, [local, months.length, urlMonth, fallbackMonth]);

  function selectMonth(value: string) {
    const month = validateMonth(value);
    if (!month) return;
    if (local) {
      setLocalMonth(month);
      return;
    }

    replaceUrlMonth(month);
  }

  return [(local ? validateMonth(localMonth) : urlMonth) ?? fallback, selectMonth] as const;
}
