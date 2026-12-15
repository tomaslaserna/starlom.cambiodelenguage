export const administrationPaths = {
  overview: "/administration",
  results: "/administration/results",
  treasury: "/administration/treasury",
  obligations: "/administration/obligations",
  contracts: "/administration/contracts",
} as const;

export type AdministrationView = keyof typeof administrationPaths;

export type AdministrationSearchParams = {
  [key: string]: string | string[] | undefined;
};

export function validAdministrationMonth(value: string | string[] | null | undefined) {
  return typeof value === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : undefined;
}

export function administrationHref(path: string, month: string | null | undefined) {
  const validMonth = validAdministrationMonth(month);
  if (!validMonth) return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}month=${validMonth}`;
}
