"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { administrationHref, administrationPaths } from "./administration-routes";

type AdministrationNavLinkProps = Omit<ComponentProps<typeof Link>, "href"> & { href: string };

export function AdministrationNavLink({ href, ...props }: AdministrationNavLinkProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const inAdministration = pathname === administrationPaths.overview || pathname.startsWith(`${administrationPaths.overview}/`);
  const months = searchParams.getAll("month");
  const month = inAdministration && months.length === 1 ? months[0] : undefined;

  return <Link {...props} href={administrationHref(href, month)} />;
}
