export type CalendarGridMode = "week" | "month";

function parseAnchor(anchor: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anchor);
  if (!match) throw new Error("La fecha de referencia no es válida");
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  if (Number.isNaN(date.getTime())) throw new Error("La fecha de referencia no es válida");
  return date;
}

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function calendarPeriod(mode: CalendarGridMode, anchor: string) {
  const selected = parseAnchor(anchor);
  const first = mode === "month"
    ? new Date(Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth(), 1, 12))
    : selected;
  const mondayOffset = (first.getUTCDay() + 6) % 7;
  const start = addDays(first, -mondayOffset);
  const length = mode === "month" ? 42 : 7;
  const dates = Array.from({ length }, (_, index) => isoDate(addDays(start, index)));
  return { dates, start: dates[0], end: dates[dates.length - 1] };
}

export function shiftCalendarAnchor(mode: CalendarGridMode, anchor: string, amount: number) {
  const selected = parseAnchor(anchor);
  if (mode === "week") return isoDate(addDays(selected, amount * 7));
  const day = selected.getUTCDate();
  const target = new Date(Date.UTC(selected.getUTCFullYear(), selected.getUTCMonth() + amount, 1, 12));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return isoDate(target);
}
