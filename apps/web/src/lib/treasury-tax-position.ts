type TaxMovement = {
  accountId: string;
  currency: string;
  direction: "inflow" | "outflow";
  amount: number;
  concept: string;
  sourceType: string;
};

type TaxAccount = { id: string; accountType: string; currency: string };

type VatPosition = {
  salesVatDebit: number;
  debitNotesVat: number;
  creditNotesVat: number;
  purchaseVatCredit: number;
};

const SIRCREB_RATE = 0.02;
const BANK_CREDIT_RATE = 0.006;
const BANK_DEBIT_RATE = 0.006;

function cents(value: number) {
  return Math.round(value * 100);
}

function amount(value: number) {
  return Math.round(value) / 100;
}

function normalized(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es");
}

function isSircreb(concept: string) {
  const value = normalized(concept);
  return value.includes("sircreb") || value.includes("regimen de recaudacion");
}

function isBankTax(concept: string) {
  const value = normalized(concept).replace(/[^a-z0-9]+/g, " ");
  return value.includes("ley 25 413") || value.includes("ley 25413")
    || value.includes("impuesto debito") || value.includes("impuesto credito")
    || value.includes("impuesto a los debitos") || value.includes("impuesto a los creditos");
}

function isTransfer(sourceType: string) {
  return sourceType === "transfer" || sourceType.startsWith("internal_transfer");
}

export function buildTreasuryTaxPosition({
  vat,
  accounts,
  movements,
}: {
  vat: VatPosition | null;
  accounts: TaxAccount[];
  movements: TaxMovement[];
}) {
  const bankAccounts = new Set(accounts
    .filter((account) => account.accountType === "bank" && account.currency === "ARS")
    .map((account) => account.id));
  let bankCreditBase = 0;
  let bankDebitBase = 0;
  let sircrebBase = 0;
  let actualSircreb = 0;
  let actualBankTax = 0;

  for (const movement of movements) {
    if (movement.currency !== "ARS" || !bankAccounts.has(movement.accountId)) continue;
    const movementCents = cents(movement.amount);
    if (movement.direction === "outflow" && isSircreb(movement.concept)) {
      actualSircreb += movementCents;
      continue;
    }
    if (movement.direction === "outflow" && isBankTax(movement.concept)) {
      actualBankTax += movementCents;
      continue;
    }
    if (isTransfer(movement.sourceType)) continue;
    if (movement.direction === "inflow") {
      bankCreditBase += movementCents;
      if (movement.sourceType === "customer_payment") sircrebBase += movementCents;
    } else {
      bankDebitBase += movementCents;
    }
  }

  const vatAccrued = vat === null ? null : cents(vat.salesVatDebit) + cents(vat.debitNotesVat)
    - cents(vat.creditNotesVat) - cents(vat.purchaseVatCredit);
  const sircrebEstimated = Math.round(sircrebBase * SIRCREB_RATE);
  const bankTaxEstimated = Math.round(bankCreditBase * BANK_CREDIT_RATE)
    + Math.round(bankDebitBase * BANK_DEBIT_RATE);
  const sircrebPending = Math.max(sircrebEstimated - actualSircreb, 0);
  const bankTaxPending = Math.max(bankTaxEstimated - actualBankTax, 0);
  const vatPending = Math.max(vatAccrued ?? 0, 0);

  return {
    assumptions: {
      sircrebRate: SIRCREB_RATE * 100,
      bankCreditRate: BANK_CREDIT_RATE * 100,
      bankDebitRate: BANK_DEBIT_RATE * 100,
    },
    vat: {
      available: vatAccrued !== null,
      accrued: vatAccrued === null ? null : amount(vatAccrued),
      pendingReserve: amount(vatPending),
      creditBalance: amount(Math.max(-(vatAccrued ?? 0), 0)),
    },
    sircreb: {
      base: amount(sircrebBase),
      estimated: amount(sircrebEstimated),
      actual: amount(actualSircreb),
      pendingReserve: amount(sircrebPending),
    },
    bankTax: {
      creditBase: amount(bankCreditBase),
      debitBase: amount(bankDebitBase),
      estimated: amount(bankTaxEstimated),
      actual: amount(actualBankTax),
      pendingReserve: amount(bankTaxPending),
    },
    actualDeductions: amount(actualSircreb + actualBankTax),
    totalPendingReserve: amount(vatPending + sircrebPending + bankTaxPending),
  };
}

export type TreasuryTaxPosition = ReturnType<typeof buildTreasuryTaxPosition>;
