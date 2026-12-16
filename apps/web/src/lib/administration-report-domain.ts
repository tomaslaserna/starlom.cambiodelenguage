const isoDate = /^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/;

function date(value: string) {
  if (!isoDate.test(value)) throw Error("La fecha del reporte no es válida");
  const parsed = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw Error("La fecha del reporte no es válida");
  return parsed;
}

function iso(value: Date) { return value.toISOString().slice(0, 10); }
function plusDays(value: string, days: number) { const result = date(value); result.setUTCDate(result.getUTCDate() + days); return iso(result); }

export function reportRange(from: string, to: string, today: string) {
  const start = date(from), end = date(to);
  date(today);
  if (end < start) throw Error("La fecha final debe ser posterior o igual a la inicial");
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days > 366) throw Error("El reporte admite un máximo de 366 días");
  const endExclusive = plusDays(to, 1);
  const first = from.endsWith("-01");
  const nextMonth = new Date(`${from.slice(0, 7)}-01T12:00:00Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const monthlyKey = first && iso(nextMonth) === endExclusive ? from.slice(0, 7) : null;
  return { from, to, endExclusive, monthlyKey, partialFuture: to > today };
}

export function reportMonthKeys(from: string, to: string) {
  const result: string[] = [];
  const cursor = new Date(`${from.slice(0, 7)}-01T12:00:00Z`);
  const last = to.slice(0, 7);
  for (let guard = 0; guard < 24; guard++) {
    const key = iso(cursor).slice(0, 7);
    result.push(key);
    if (key === last) return result;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  throw Error("Rango mensual fuera de límite");
}

export function weeklySalesProgression(from: string, to: string, rows: { date: string; total: number }[]) {
  const totals = new Map(rows.map((row) => [row.date, Math.round(row.total * 100)]));
  const result: { from: string; to: string; total: number }[] = [];
  for (let cursor = from; cursor <= to; cursor = plusDays(cursor, 7)) {
    const weekTo = plusDays(cursor, 6) > to ? to : plusDays(cursor, 6);
    let cents = 0;
    for (let day = cursor; day <= weekTo; day = plusDays(day, 1)) cents += totals.get(day) ?? 0;
    result.push({ from: cursor, to: weekTo, total: cents / 100 });
  }
  return result;
}
