export type SalesRaceParticipantInput = {
  id: string;
  name: string;
  color: string;
  displayOrder: number;
};

export type SalesRaceDailyRow = {
  date: string;
  sellerId: string | null;
  amount: number;
  salesCount: number;
  lastSaleAt: string | null;
};

export type SalesRacePoint = { date: string; amount: number };

export type SalesRaceParticipant = SalesRaceParticipantInput & {
  position: number;
  amount: number;
  salesCount: number;
  progressPercent: number;
  lastSaleAt: string | null;
  series: SalesRacePoint[];
};

export type SalesRaceSnapshot = {
  period: string;
  generatedAt: string;
  goal: number;
  teamTotal: number;
  assignedTotal: number;
  unassignedTotal: number;
  unassignedSalesCount: number;
  reconciliationDifference: number;
  progressPercent: number;
  participants: SalesRaceParticipant[];
};

const money = (value: number) => Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
const percent = (amount: number, goal: number) => goal > 0 ? Math.round((amount / goal) * 10_000) / 100 : 0;

function calendarDates(period: string, generatedAt: string) {
  const start = new Date(`${period.slice(0, 7)}-01T00:00:00Z`);
  const generated = new Date(`${generatedAt.slice(0, 10)}T00:00:00Z`);
  const monthEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  const end = generated < start ? start : generated > monthEnd ? monthEnd : generated;
  const dates: string[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    dates.push(cursor.toISOString().slice(0, 10));
  }
  return dates;
}

export function buildSalesRaceSnapshot(input: {
  period: string;
  goal: number;
  participants: SalesRaceParticipantInput[];
  dailyRows: SalesRaceDailyRow[];
  generatedAt?: string;
}): SalesRaceSnapshot {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const participantIds = new Set(input.participants.map((item) => item.id));
  const dates = calendarDates(input.period, generatedAt);
  const rowsBySeller = new Map<string, SalesRaceDailyRow[]>();
  let unassignedTotal = 0;
  let unassignedSalesCount = 0;

  for (const row of input.dailyRows) {
    if (!row.sellerId || !participantIds.has(row.sellerId)) {
      unassignedTotal = money(unassignedTotal + row.amount);
      unassignedSalesCount += row.salesCount;
      continue;
    }
    const rows = rowsBySeller.get(row.sellerId) ?? [];
    rows.push(row);
    rowsBySeller.set(row.sellerId, rows);
  }

  const participants = input.participants.map((participant) => {
    const rows = rowsBySeller.get(participant.id) ?? [];
    const byDate = new Map(rows.map((row) => [row.date, row]));
    let cumulative = 0;
    const series = dates.map((date) => {
      cumulative = money(cumulative + (byDate.get(date)?.amount ?? 0));
      return { date, amount: cumulative };
    });
    const amount = money(rows.reduce((sum, row) => sum + row.amount, 0));
    const lastSaleAt = rows.map((row) => row.lastSaleAt).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
    return {
      ...participant,
      amount,
      salesCount: rows.reduce((sum, row) => sum + row.salesCount, 0),
      progressPercent: percent(amount, input.goal),
      lastSaleAt,
      series,
      position: 0,
    };
  }).sort((a, b) =>
    b.amount - a.amount || b.salesCount - a.salesCount || a.name.localeCompare(b.name, "es"),
  ).map((item, index) => ({ ...item, position: index + 1 }));

  const assignedTotal = money(participants.reduce((sum, item) => sum + item.amount, 0));
  const teamTotal = money(assignedTotal + unassignedTotal);
  return {
    period: input.period,
    generatedAt,
    goal: money(input.goal),
    teamTotal,
    assignedTotal,
    unassignedTotal,
    unassignedSalesCount,
    reconciliationDifference: money(teamTotal - assignedTotal - unassignedTotal),
    progressPercent: percent(teamTotal, input.goal),
    participants,
  };
}
