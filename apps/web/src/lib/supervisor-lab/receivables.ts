import "server-only";
import type { AuthSession } from "@/lib/auth";
import { customerAccessIds } from "@/lib/customer-access";
import { listOpenCustomerAccounts } from "@/lib/customer-accounts";
import { withCompanyReadSnapshot } from "@/lib/db";
import { money } from "@/lib/order-pricing";
import { localDateIso } from "@/lib/timezone";

export async function readCollectionPriorities(session: AuthSession, through: string, today: string, from?: string) {
  // Apply payments before filtering dates. A later payment can settle an older debit.
  return withCompanyReadSnapshot(session.companyId, async () => {
    const customerIds = await customerAccessIds(session);
    if (customerIds?.length === 0) return [];
    const { accounts } = await listOpenCustomerAccounts(session.companyId, { customerIds, includeOpenDebits: true });
    return accounts.flatMap(account => {
      if (account.balance <= 0) return [];
      return (account.openDebits ?? []).flatMap(debit => {
        const dueDate = debit.dueDate ?? debit.date;
        if (dueDate > through || (from && dueDate < from)) return [];
        return [{
          clientId: account.clientId,
          customerName: account.name,
          dueDate,
          amount: debit.amount,
          status: dueDate < today ? "overdue" as const : dueDate === today ? "today" as const : "upcoming" as const,
        }];
      });
    }).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amount - a.amount);
  });
}

export async function getReceivables(session: AuthSession, through: string, from?: string, offset = 0) {
  const today = localDateIso();
  const priorities = await readCollectionPriorities(session, through, today, from);
  const totals = { overdue: 0, dueToday: 0, upcoming: 0, total: 0 };
  type Customer = Omit<typeof totals, "total"> & { name: string; earliestDue: string; amount: number; href: string };
  const byCustomer = new Map<string, Customer>();
  for (const row of priorities) {
    const customer = byCustomer.get(row.clientId) ?? {
      name: row.customerName, earliestDue: row.dueDate, href: `/payments/accounts/${row.clientId}`,
      amount: 0, overdue: 0, dueToday: 0, upcoming: 0,
    };
    const bucket = row.status === "today" ? "dueToday" : row.status;
    customer[bucket] = money(customer[bucket] + row.amount);
    customer.amount = money(customer.amount + row.amount);
    totals[bucket] = money(totals[bucket] + row.amount);
    totals.total = money(totals.total + row.amount);
    byCustomer.set(row.clientId, customer);
  }
  const rows = [...byCustomer.values()].sort((a, b) => a.earliestDue.localeCompare(b.earliestDue) || b.amount - a.amount);
  const end = offset + 15;
  return {
    today, from: from ?? null, through, ...totals, customerCount: rows.length,
    customers: rows.slice(offset, end), nextOffset: rows.length > end ? end : null,
    sourceHref: "/payments/accounts",
    interpretation: "Saldos abiertos actuales por vencimiento según Cuentas corrientes. Los totales cubren toda la selección. earliestDue es el primer vencimiento de cada cliente, no necesariamente el de todo su saldo.",
  };
}
