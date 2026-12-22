export const CUSTOMER_BUSINESS_SEGMENTS = [
  "Restaurante", "Carnicería", "Cafetería", "Bar", "Salón de eventos", "Cancha o club deportivo",
  "Consorcio", "Fábrica o industria", "Salud o rehabilitación", "Hotelería", "Comercio",
  "Empresa de limpieza", "Institución", "Otro",
] as const;

export type CustomerBusinessSegment = (typeof CUSTOMER_BUSINESS_SEGMENTS)[number];

export const CUSTOMER_PORTFOLIOS = [
  { value: "mayorista", label: "Mayoristas" },
  { value: "minorista", label: "Minoristas" },
] as const;

export type CustomerPortfolio = (typeof CUSTOMER_PORTFOLIOS)[number]["value"];

export function normalizeCustomerPortfolio(value: unknown): CustomerPortfolio | null {
  const normalized = typeof value === "string" ? value.trim().toLowerCase() : "";
  return normalized === "mayorista" || normalized === "minorista" ? normalized : null;
}

/** Only used when creating a legacy/API customer without an explicit portfolio. */
export function initialCustomerPortfolio(priceList: string): CustomerPortfolio {
  return priceList.trim().toLowerCase() === "minorista" ? "minorista" : "mayorista";
}

