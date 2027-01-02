"use client";

import * as React from "react";
import { ListChecks } from "lucide-react";
import { DoseCalendar } from "./dose-calendar";
import { useDoseDay, type AnalyticsAccess } from "./analytics-access";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { DosePhotoThumbnail } from "@/components/dose-photo-thumbnail";

const STATUS: Record<string, { label: string; style: string }> = {
  TAKEN_ON_TIME: { label: "Taken on time", style: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  TAKEN_LATE: { label: "Taken late", style: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  MISSED: { label: "Missed", style: "bg-red-500/15 text-red-700 dark:text-red-300" },
  SKIPPED: { label: "Skipped", style: "bg-muted text-muted-foreground" },
  OVERDUE: { label: "Overdue", style: "bg-orange-500/15 text-orange-700 dark:text-orange-300" },
  PENDING: { label: "Scheduled", style: "bg-muted text-muted-foreground" },
  UNKNOWN: { label: "Unknown", style: "bg-muted text-muted-foreground" },
};

export function fullDay(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  }).format(new Date(date + "T12:00:00Z"));
}
function wallTime(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const d = new Date(value.slice(0, 16) + ":00Z");
  if (!Number.isFinite(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric", minute: "2-digit", timeZone: "UTC",
  }).format(d);
}
function duration(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? h + "h" : "", m ? m + "m" : ""].filter(Boolean).join(" ") || "under 1m";
}

export function DoseDayDetails({
  access, date, today, timeZone, onDateChange,
}: {
  access: AnalyticsAccess; date: string; today: string; timeZone: string;
  onDateChange: (date: string) => void;
}) {
  const query = useDoseDay(access, date, timeZone);
  const entries = query.data?.pages.flatMap((p) => p.entries) ?? [];
  return (
    <section id="dose-day-details" aria-label="Daily dose details"
      className="scroll-mt-20 space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold">
            <ListChecks className="h-5 w-5 text-primary" aria-hidden="true" /> Daily dose details
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose a day to see each scheduled dose and its recorded outcome.
          </p>
        </div>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <DoseCalendar access={access} date={date} today={today}
          timeZone={timeZone} onDateChange={onDateChange} />
        <div className="min-w-0 space-y-3">
      <h3 className="text-lg font-semibold">{fullDay(date)}</h3>
      {query.isLoading ? (
        <p className="text-sm text-muted-foreground" role="status">Loading doses…</p>
      ) : query.isError ? (
        <p className="text-sm" role="alert">Could not load this day.{" "}
          <button type="button" className="underline" onClick={() => query.refetch()}>Try again</button>
        </p>
      ) : entries.length === 0 ? (
        <p className="rounded-xl bg-muted/50 p-4 text-sm text-muted-foreground">
          No scheduled doses found for this date.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {entries.map((entry) => {
            const status = STATUS[entry.status] ?? STATUS.UNKNOWN!;
            const scheduledTime = wallTime(entry.scheduled) ?? "Time unavailable";
            const takenTime = wallTime(entry.recordedLocal);
            const otherDay = entry.recordedLocal?.slice(0, 10);
            return (
              <li key={entry.id} className="flex flex-wrap items-start justify-between gap-3 p-3 sm:p-4">
                <div className="min-w-0">
                  <p className="font-semibold [overflow-wrap:anywhere]">{entry.name}
                    {entry.dose != null && entry.unit ? " · " + entry.dose + " " + entry.unit : ""}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">Scheduled {scheduledTime}</p>
                  {(entry.status === "TAKEN_ON_TIME" || entry.status === "TAKEN_LATE") && (
                    <p className="mt-1 text-sm text-muted-foreground">
                      {takenTime
                        ? "Recorded taken " + (otherDay && otherDay !== date ? fullDay(otherDay) + " at " : "") + takenTime
                        : "Taken time not recorded"}
                      {entry.minutesLate != null && entry.minutesLate > 0
                        ? " · " + duration(entry.minutesLate) + " after schedule" : ""}
                    </p>
                  )}
                  {entry.timeZone !== timeZone && (
                    <p className="mt-1 text-xs text-muted-foreground">Time zone: {entry.timeZone}</p>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", status.style)}>
                    {status.label}
                  </span>
                  {access.kind === "owner" && (entry.status === "TAKEN_ON_TIME" || entry.status === "TAKEN_LATE") && (
                    entry.hasPhoto
                      ? <DosePhotoThumbnail key={entry.id} entryId={entry.id} name={entry.name} />
                      : <span className="text-xs text-muted-foreground">No photo synced</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {query.hasNextPage && <Button type="button" variant="outline" disabled={query.isFetchingNextPage}
        onClick={() => query.fetchNextPage()}>
        {query.isFetchingNextPage ? "Loading…" : "Show more doses"}
      </Button>}
        </div>
      </div>
    </section>
  );
}