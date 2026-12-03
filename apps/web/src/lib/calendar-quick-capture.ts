export type CalendarCaptureCandidate = {
  id: string;
  name: string;
  username?: string;
  type?: string;
};

export type CalendarCaptureContext = {
  now?: string | Date;
  timeZone?: string;
  assignees?: CalendarCaptureCandidate[];
  entities?: CalendarCaptureCandidate[];
};

export type CalendarCaptureProposal = {
  originalText: string;
  title: string;
  startsAt: string | null;
  assigneeCandidates: CalendarCaptureCandidate[];
  entityCandidates: CalendarCaptureCandidate[];
  availableAssignees: CalendarCaptureCandidate[];
  availableEntities: CalendarCaptureCandidate[];
  recurrence: { type: "none" | "daily" | "weekly" | "monthly"; dayOfWeek?: number; dayOfMonth?: number; time?: string };
  issues: string[];
  confidence: "high" | "needs_confirmation";
};

type RecurrenceChoice = CalendarCaptureProposal["recurrence"]["type"];

const WEEKDAYS: Record<string, number> = {
  domingo: 0,
  lunes: 1,
  martes: 2,
  miercoles: 3,
  jueves: 4,
  viernes: 5,
  sabado: 6,
};

function normalized(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

function localParts(date: Date, timeZone: string) {
  const entries = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(entries.map((entry) => [entry.type, entry.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function zonedDateTimeIso(
  target: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
) {
  const targetWall = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute, 0);
  let instant = targetWall;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const seen = localParts(new Date(instant), timeZone);
    const seenWall = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    instant += targetWall - seenWall;
  }
  return new Date(instant).toISOString();
}

function addCalendarDays(parts: ReturnType<typeof localParts>, days: number) {
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days, 12));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function cleanTitle(value: string) {
  return value
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function timeFor(parts: ReturnType<typeof localParts>) {
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function resolveCalendarRecurrence(
  selected: RecurrenceChoice,
  proposed: CalendarCaptureProposal["recurrence"] | null | undefined,
  startsAt: string,
  timeZone = "America/Argentina/Cordoba",
): CalendarCaptureProposal["recurrence"] {
  if (selected === "none") return { type: "none" };
  if (selected === proposed?.type) return proposed;
  const parts = localParts(new Date(startsAt), timeZone);
  if (selected === "weekly") {
    const dayOfWeek = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    return { type: "weekly", dayOfWeek, time: timeFor(parts) };
  }
  if (selected === "monthly") return { type: "monthly", dayOfMonth: parts.day, time: timeFor(parts) };
  return { type: "daily", time: timeFor(parts) };
}

function candidateMatches(candidate: CalendarCaptureCandidate, query: string) {
  const needle = normalized(query);
  const names = [candidate.name, candidate.username ?? ""].map(normalized).filter(Boolean);
  return names.some((name) => name === needle || name.startsWith(`${needle} `) || name.split(" ").includes(needle));
}

export function parseCalendarCapture(text: string, context: CalendarCaptureContext = {}): CalendarCaptureProposal {
  const originalText = String(text ?? "");
  let title = originalText.trim();
  const issues: string[] = [];
  const now = new Date(context.now ?? new Date());
  const timeZone = context.timeZone || "America/Argentina/Cordoba";
  const current = localParts(now, timeZone);
  let startsAt: string | null = null;
  let recurrence: CalendarCaptureProposal["recurrence"] = { type: "none" };

  if (!title) issues.push("empty_input");
  if (title.length > 500) issues.push("input_too_long");

  const assignment = title.match(/\basignar\s+a\s+([\p{L}.'-]+(?:\s+[\p{L}.'-]+)*)\s*$/iu);
  const assignmentQuery = assignment?.[1]?.trim() ?? "";
  const assigneeCandidates = assignmentQuery
    ? (context.assignees ?? []).filter((candidate) => candidateMatches(candidate, assignmentQuery))
    : [];
  if (assignmentQuery && assigneeCandidates.length === 0) issues.push("assignee_not_found");
  if (assigneeCandidates.length > 1) issues.push("assignee_ambiguous");
  if (assignment) title = title.replace(assignment[0], " ");

  const normalizedTitle = normalized(title);
  const malformedTime = normalizedTitle.match(/(?:a\s+las\s+)?(\d{1,2}):(\d{2})/);
  if (malformedTime && (Number(malformedTime[1]) > 23 || Number(malformedTime[2]) > 59)) {
    issues.push("schedule_invalid");
  } else {
    const relative = title.match(/\ben\s+(\d{1,4})\s+minutos?\b/iu);
    const relativeHour = title.match(/\ben\s+una?\s+hora\b/iu);
    const weekly = title.match(/\btodos\s+los\s+(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);
    const numericDate = title.match(/\b(?:el\s+)?(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);
    const dayAfterTomorrow = title.match(/\bpasado\s+ma[nñ]ana(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);
    const tomorrow = title.match(/\bma[nñ]ana(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);
    const today = title.match(/\bhoy(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);
    const weekday = title.match(/\bel\s+(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)(?:\s+(?:a\s+las\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:hs?|horas?)?)?/iu);

    if (relative) {
      const minutes = Number(relative[1]);
      if (minutes < 1 || minutes > 10080) issues.push("schedule_invalid");
      else startsAt = new Date(now.getTime() + minutes * 60_000).toISOString();
      title = title.replace(relative[0], " ");
    } else if (relativeHour) {
      startsAt = new Date(now.getTime() + 60 * 60_000).toISOString();
      title = title.replace(relativeHour[0], " ");
    } else if (weekly) {
      const dayOfWeek = WEEKDAYS[normalized(weekly[1])];
      const hour = Number(weekly[2] ?? 9);
      const minute = Number(weekly[3] ?? 0);
      if (hour > 23 || minute > 59) issues.push("schedule_invalid");
      else {
        let days = (dayOfWeek - new Date(Date.UTC(current.year, current.month - 1, current.day)).getUTCDay() + 7) % 7;
        if (days === 0 && (hour < current.hour || (hour === current.hour && minute <= current.minute))) days = 7;
        const date = addCalendarDays(current, days);
        startsAt = zonedDateTimeIso({ ...date, hour, minute }, timeZone);
        recurrence = { type: "weekly", dayOfWeek, time: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
      }
      title = title.replace(weekly[0], " ");
    } else if (numericDate) {
      const day = Number(numericDate[1]);
      const month = Number(numericDate[2]);
      let year = numericDate[3] ? Number(numericDate[3]) : current.year;
      if (year < 100) year += 2000;
      const hour = Number(numericDate[4] ?? 9);
      const minute = Number(numericDate[5] ?? 0);
      const check = new Date(Date.UTC(year, month - 1, day));
      if (hour > 23 || minute > 59 || check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) issues.push("schedule_invalid");
      else startsAt = zonedDateTimeIso({ year, month, day, hour, minute }, timeZone);
      title = title.replace(numericDate[0], " ");
    } else if (dayAfterTomorrow) {
      const hour = Number(dayAfterTomorrow[1] ?? 9);
      const minute = Number(dayAfterTomorrow[2] ?? 0);
      if (hour > 23 || minute > 59) issues.push("schedule_invalid");
      else startsAt = zonedDateTimeIso({ ...addCalendarDays(current, 2), hour, minute }, timeZone);
      title = title.replace(dayAfterTomorrow[0], " ");
    } else if (tomorrow) {
      const hour = Number(tomorrow[1] ?? 9);
      const minute = Number(tomorrow[2] ?? 0);
      if (hour > 23 || minute > 59) issues.push("schedule_invalid");
      else startsAt = zonedDateTimeIso({ ...addCalendarDays(current, 1), hour, minute }, timeZone);
      title = title.replace(tomorrow[0], " ");
    } else if (today) {
      const hour = Number(today[1] ?? current.hour);
      const minute = Number(today[2] ?? current.minute);
      if (hour > 23 || minute > 59) issues.push("schedule_invalid");
      else startsAt = zonedDateTimeIso({ year: current.year, month: current.month, day: current.day, hour, minute }, timeZone);
      title = title.replace(today[0], " ");
    } else if (weekday) {
      const dayOfWeek = WEEKDAYS[normalized(weekday[1])];
      const hour = Number(weekday[2] ?? 9);
      const minute = Number(weekday[3] ?? 0);
      if (hour > 23 || minute > 59) issues.push("schedule_invalid");
      else {
        let days = (dayOfWeek - new Date(Date.UTC(current.year, current.month - 1, current.day)).getUTCDay() + 7) % 7;
        if (days === 0 && (hour < current.hour || (hour === current.hour && minute <= current.minute))) days = 7;
        const date = addCalendarDays(current, days);
        startsAt = zonedDateTimeIso({ ...date, hour, minute }, timeZone);
      }
      title = title.replace(weekday[0], " ");
    }
  }

  if (!startsAt && !issues.includes("schedule_invalid") && title) issues.push("schedule_missing");
  const searchableText = normalized(originalText.replace(assignment?.[0] ?? "", " "));
  const entityCandidates = (context.entities ?? []).filter((candidate) => {
    const name = normalized(candidate.name);
    return name.length >= 3 && searchableText.includes(name);
  });
  if (entityCandidates.length > 1) issues.push("entity_ambiguous");

  title = cleanTitle(title);
  if (!title && !issues.includes("empty_input")) issues.push("title_missing");
  return {
    originalText,
    title,
    startsAt,
    assigneeCandidates,
    entityCandidates,
    availableAssignees: context.assignees ?? [],
    availableEntities: context.entities ?? [],
    recurrence,
    issues,
    confidence: issues.length ? "needs_confirmation" : "high",
  };
}
