export type PortalGroupClient = {
  id: string;
  name: string;
  address: string;
  locality: string;
};

export type PortalGroupSale = {
  client_id: string;
  date: string;
  status: string;
  total: string;
};

export type PortalBranchSummary = {
  clientId: string;
  name: string;
  locality: string;
  balance: number;
  deliveredTotal: number;
  deliveredLast90Days: number;
  deliveredOrders: number;
  lastPurchaseDate: string | null;
  status: "active" | "inactive" | "never";
};

const money = (value: number) => Math.round(value * 100) / 100;

function validAmount(value: string) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
}

export function buildPortalGroupSummary({
  clients,
  sales,
  balances,
  now = new Date(),
}: {
  clients: PortalGroupClient[];
  sales: PortalGroupSale[];
  balances: Record<string, number>;
  now?: Date;
}) {
  const allowedIds = new Set(clients.map((client) => client.id));
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 90);
  const cutoffDate = cutoff.toISOString().slice(0, 10);

  const branches: PortalBranchSummary[] = clients.map((client) => {
    const delivered = sales.filter(
      (sale) =>
        sale.client_id === client.id &&
        sale.status.toLocaleLowerCase("es") === "entregado",
    );
    const deliveredTotal = money(
      delivered.reduce((sum, sale) => sum + validAmount(sale.total), 0),
    );
    const recent = delivered.filter((sale) => sale.date >= cutoffDate);
    const deliveredLast90Days = money(
      recent.reduce((sum, sale) => sum + validAmount(sale.total), 0),
    );
    const lastPurchaseDate = delivered.reduce<string | null>(
      (latest, sale) => (!latest || sale.date > latest ? sale.date : latest),
      null,
    );
    return {
      clientId: client.id,
      name: client.name,
      locality: client.locality,
      balance: money(Number(balances[client.id] ?? 0)),
      deliveredTotal,
      deliveredLast90Days,
      deliveredOrders: delivered.length,
      lastPurchaseDate,
      status: delivered.length === 0 ? "never" : recent.length > 0 ? "active" : "inactive",
    };
  });

  branches.sort(
    (left, right) =>
      right.deliveredLast90Days - left.deliveredLast90Days ||
      right.deliveredTotal - left.deliveredTotal ||
      left.name.localeCompare(right.name, "es"),
  );

  return {
    balance: money(
      clients.reduce((sum, client) => sum + Number(balances[client.id] ?? 0), 0),
    ),
    deliveredTotal: money(branches.reduce((sum, branch) => sum + branch.deliveredTotal, 0)),
    deliveredLast90Days: money(
      branches.reduce((sum, branch) => sum + branch.deliveredLast90Days, 0),
    ),
    activeBranches: branches.filter((branch) => branch.status === "active").length,
    inactiveBranches: branches.filter((branch) => branch.status !== "active").length,
    branches: branches.filter((branch) => allowedIds.has(branch.clientId)),
  };
}
