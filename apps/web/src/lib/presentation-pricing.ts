import {
  lineSubtotal,
  money,
  normalizePriceListKey,
  priceForList,
  type ProductPriceMap,
} from "@/lib/order-pricing";

export type PresentationPriceResult = {
  officeDiscount: boolean;
  presentationUnits: number;
  improvedQuantity: number;
  regularQuantity: number;
  improvedUnitPrice: number;
  regularUnitPrice: number;
  effectiveUnitPrice: number;
  subtotal: number;
  regularSubtotal: number;
  savingsApplied: number;
  completedQuantity: number;
  additionalQuantity: number;
  completedSubtotal: number;
  completedRegularSubtotal: number;
  potentialSavings: number;
  unitsToNextPresentation: number | null;
  appliesImprovedPrice: boolean;
};

export function normalizePresentationUnits(value: unknown) {
  const parsed = Math.trunc(Number(value));
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 9999 ? parsed : 1;
}

export function presentationPriceForLine(input: {
  productCode?: string;
  productUnit?: string;
  prices: ProductPriceMap;
  priceListName: string | null | undefined;
  presentationUnits: number;
  quantity: number;
  discount?: number;
}): PresentationPriceResult {
  const quantity = Math.max(0, Math.trunc(Number(input.quantity) || 0));
  const presentationUnits = normalizePresentationUnits(input.presentationUnits);
  const regularUnitPrice = money(priceForList(input.prices, input.priceListName));
  const officeDiscount = /^OFI-/i.test(input.productCode ?? "");
  const closedRetailPack = officeDiscount && /^(PAQUETE|CAJA)$/i.test(input.productUnit ?? "");
  const eligible = (officeDiscount || normalizePriceListKey(input.priceListName) === "2") && (presentationUnits > 1 || closedRetailPack);
  const candidateImprovedPrice = eligible
    ? officeDiscount ? money(regularUnitPrice * 0.9) : money(priceForList(input.prices, "L1 - suave"))
    : regularUnitPrice;
  const improvedUnitPrice = candidateImprovedPrice > 0 ? candidateImprovedPrice : regularUnitPrice;
  const improvedQuantity = eligible ? Math.floor(quantity / presentationUnits) * presentationUnits : 0;
  const regularQuantity = quantity - improvedQuantity;
  const undiscountedSubtotal = money(
    improvedQuantity * improvedUnitPrice + regularQuantity * regularUnitPrice,
  );
  const discount = Math.min(100, Math.max(0, Number(input.discount) || 0));
  const subtotal = lineSubtotal(undiscountedSubtotal, 1, discount);
  const regularSubtotal = lineSubtotal(quantity * regularUnitPrice, 1, discount);
  const effectiveUnitPrice = quantity > 0 ? money(undiscountedSubtotal / quantity) : regularUnitPrice;
  const remainder = quantity % presentationUnits;
  const unitsToNextPresentation = eligible && quantity > 0 && remainder > 0
    ? presentationUnits - remainder
    : null;
  const completedQuantity = unitsToNextPresentation ? quantity + unitsToNextPresentation : quantity;
  const additionalQuantity = completedQuantity - quantity;
  const completedSubtotal = eligible && completedQuantity > 0
    ? lineSubtotal(completedQuantity * improvedUnitPrice, 1, discount)
    : subtotal;
  const completedRegularSubtotal = eligible && completedQuantity > 0
    ? lineSubtotal(completedQuantity * regularUnitPrice, 1, discount)
    : regularSubtotal;

  return {
    officeDiscount,
    presentationUnits,
    improvedQuantity,
    regularQuantity,
    improvedUnitPrice,
    regularUnitPrice,
    effectiveUnitPrice,
    subtotal,
    regularSubtotal,
    savingsApplied: money(Math.max(0, regularSubtotal - subtotal)),
    completedQuantity,
    additionalQuantity,
    completedSubtotal,
    completedRegularSubtotal,
    potentialSavings: money(Math.max(0, completedRegularSubtotal - completedSubtotal)),
    unitsToNextPresentation,
    appliesImprovedPrice: improvedQuantity > 0 && improvedUnitPrice < regularUnitPrice,
  };
}

export function presentationSuggestion(productName: string, result: PresentationPriceResult) {
  if (!result.unitsToNextPresentation) return null;
  const units = result.unitsToNextPresentation;
  return `Agregando ${units} ${units === 1 ? "unidad" : "unidades"} de ${productName}, completa la presentación de ${result.presentationUnits} y accede ${result.officeDiscount ? "al 10% de descuento" : "al precio L1"} para ese bloque.`;
}
