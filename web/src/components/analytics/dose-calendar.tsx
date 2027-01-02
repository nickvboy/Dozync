"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { api } from "@/trpc/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const OUTCOMES = [
  { key: "takenOnTime", label: "On time", color: "bg-emerald-500" },
  { key: "takenLate", label: "Late", color: "bg-amber-500" },
  { key: "missed", label: "Missed", color: "bg-red-500" },
  { key: "skipped", label: "Skipped", color: "bg-slate-400" },
  { key: "overdue", label: "Overdue", color: "bg-orange-500" },
] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function moveCalendarMonth(month: string, amount: number): string {
  const d = new Date(month + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + amount);
  return d.toISOString().slice(0, 7);
}

export function calendarDates(month: string): (string | null)[] {
  const first = new Date(month + "-01T00:00:00Z");
  const end = new Date(first);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const days = Math.round((end.getTime() - first.getTime()) / 86_400_000);
  const leading = first.getUTCDay();
  const length = Math.ceil((leading + days) / 7) * 7;
  return Array.from({ length }, (_, i) =>
    i < leading || i >= leading + days ? null
      : month + "-" + String(i - leading + 1).padStart(2, "0"),
  );
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(month + "-01T12:00:00Z"));
}
function dateLabel(date: string) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(new Date(date + "T12:00:00Z"));
}

export function DoseCalendar({
  profileId, date, today, timeZone, onDateChange,
}: {
  profileId: string; date: string; today: string; timeZone: string;
  onDateChange: (date: string) => void;
}) {
  const [month, setMonth] = React.useState(date.slice(0, 7));
  React.useEffect(() => { setMonth(date.slice(0, 7)); }, [date]);
  const query = api.analytics.calendarMonth.useQuery(
    { profileId, month, timeZone },
    { staleTime: 15_000, refetchInterval: 15_000 },
  );
  const days = new Map(query.data?.days.map((day) => [day.date, day]) ?? []);
  function choose(day: string) {
    setMonth(day.slice(0, 7));
    onDateChange(day);
  }
  return (
    <div role="group" aria-label="Dose calendar" className="space-y-3 rounded-xl border border-border p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="outline" size="icon" aria-label="Previous month"
          disabled={month <= "0001-01"} onClick={() => setMonth(moveCalendarMonth(month, -1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <h3 className="text-center font-semibold" aria-live="polite">{monthLabel(month)}</h3>
        <Button type="button" variant="outline" size="icon" aria-label="Next month"
          disabled={month >= today.slice(0, 7)} onClick={() => setMonth(moveCalendarMonth(month, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAYS.map((day) => <span key={day} className="text-center text-[11px] font-medium text-muted-foreground">{day}</span>)}
        {calendarDates(month).map((day, i) => {
          if (!day) return <span key={"blank-" + i} aria-hidden="true" />;
          const info = days.get(day);
          const outcomes = OUTCOMES.filter((o) => info && info[o.key] > 0);
          const description = outcomes.map((o) => o.label + ": " + info![o.key]).join(", ");
          return (
            <button key={day} type="button" disabled={day > today}
              aria-label={dateLabel(day) + (description ? ", " + description : ", no recorded outcomes")}
              aria-pressed={day === date} aria-current={day === today ? "date" : undefined}
              title={description || dateLabel(day)} onClick={() => choose(day)}
              className={cn(
                "flex min-h-10 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-0.5 py-1 text-sm",
                "focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35",
                day === date ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                day === today && day !== date && "ring-1 ring-primary",
              )}>
              <span>{Number(day.slice(-2))}</span>
              <span className="flex min-h-1.5 items-center justify-center gap-0.5" aria-hidden="true">
                {outcomes.map((o) => <span key={o.key} className={cn("h-1.5 w-1.5 rounded-full", o.color)} />)}
              </span>
            </button>
          );
        })}
      </div>
      {query.isError && <p role="alert" className="text-xs text-muted-foreground">
        Calendar markers could not load. <button type="button" className="underline" onClick={() => query.refetch()}>Retry</button>
      </p>}
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {OUTCOMES.map((o) => <span key={o.key} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span className={cn("h-2 w-2 rounded-full", o.color)} aria-hidden="true" />{o.label}
        </span>)}
      </div>
      {(date !== today || month !== today.slice(0, 7)) && (
        <Button type="button" variant="ghost" size="sm" onClick={() => choose(today)}>Today</Button>
      )}
    </div>
  );
}