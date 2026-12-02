import CalendarPage from "@/app/calendar/page";

export default function CrmCalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <CalendarPage crmMode searchParams={searchParams} />;
}
