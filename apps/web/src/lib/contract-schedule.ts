import { dailyDate } from "./administration-daily-inputs.ts";
import { lastDayOfMonth, shiftMonthKey } from "./month-range.ts";

export type ContractAmounts = {
  amountCents: number;
  principalCents: number;
  interestCents: number;
  currency: string;
};

export type ContractScheduleRevision = ContractAmounts & { effectiveInstallmentNumber: number };

export type ContractScheduleInput = ContractAmounts & {
  firstDueDate: string;
  dueDay: number;
  installmentCount?: number | null;
  endDate?: string | null;
  nextUnpaidNumber: number;
  /** Oldest first. A subsequent revision can supersede an earlier one at the same number. */
  revisions?: readonly ContractScheduleRevision[];
};

export type ContractScheduleItem = ContractAmounts & {
  number: number;
  period: string;
  dueDate: string;
};

function validateAmounts(terms: ContractAmounts, currency: string) {
  const { amountCents, principalCents, interestCents } = terms;
  if (!/^[A-Z]{3}$/.test(currency) || terms.currency !== currency)
    throw Error("Usá una sola moneda válida para todo el contrato");
  if (![amountCents, principalCents, interestCents].every(Number.isSafeInteger)
      || amountCents <= 0 || principalCents < 0 || interestCents < 0
      || amountCents - principalCents !== interestCents)
    throw Error("El capital y el interés deben sumar el importe positivo de la cuota");
}

export function buildContractSchedule(input: ContractScheduleInput): ContractScheduleItem[] {
  const { firstDueDate, dueDay, installmentCount, endDate, nextUnpaidNumber, currency } = input;
  dailyDate.parse(firstDueDate);
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)
    throw Error("El día de vencimiento debe estar entre 1 y 31");

  const firstMonth = firstDueDate.slice(0, 7);
  function dueDateFor(number: number) {
    if (number === 1) return firstDueDate;
    const month = shiftMonthKey(firstMonth, number - 1);
    const requested = month + "-" + String(dueDay).padStart(2, "0");
    const last = lastDayOfMonth(month);
    return requested < last ? requested : last;
  }

  let count = installmentCount;
  if (endDate != null) {
    dailyDate.parse(endDate);
    if (endDate < firstDueDate) throw Error("La fecha final es anterior a la primera cuota");
    const [year, month] = firstMonth.split("-").map(Number);
    const [endYear, endMonth] = endDate.split("-").map(Number);
    const months = (endYear - year) * 12 + endMonth - month + 1;
    const byDate = dueDateFor(months) > endDate ? months - 1 : months;
    if (count != null && count !== byDate) throw Error("La cantidad de cuotas no coincide con la fecha final");
    count = byDate;
  }
  // Obligation periods support 2000-01 through 2099-12.
  if (count == null || !Number.isSafeInteger(count) || count < 1 || count > 1200
      || shiftMonthKey(firstMonth, count - 1) > "2099-12")
    throw Error("Indicá una cantidad de cuotas o fecha final válida");
  if (!Number.isInteger(nextUnpaidNumber) || nextUnpaidNumber < 1 || nextUnpaidNumber > count)
    throw Error("Indicá la próxima cuota impaga dentro del plazo del contrato");

  validateAmounts(input, currency);
  const changes = new Map<number, ContractScheduleRevision>();
  for (const revision of input.revisions ?? []) {
    const n = revision.effectiveInstallmentNumber;
    if (!Number.isInteger(n) || n < nextUnpaidNumber || n > count)
      throw Error("El ajuste debe comenzar en una cuota del cronograma");
    validateAmounts(revision, currency);
    changes.set(n, revision);
  }

  let terms: ContractAmounts = input;
  const schedule: ContractScheduleItem[] = [];
  for (let number = nextUnpaidNumber; number <= count; number++) {
    terms = changes.get(number) ?? terms;
    const dueDate = dueDateFor(number);
    const { amountCents, principalCents, interestCents } = terms;
    schedule.push({ number, period: dueDate.slice(0, 7), dueDate, amountCents, principalCents, interestCents, currency });
  }
  return schedule;
}
