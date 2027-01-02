"use client";

import * as React from "react";
import { AlarmClockOff, CheckCircle2, Clock, Hourglass, Pill, TrendingUp } from "lucide-react";
import {
  ANALYTICS_LABELS,
  ANALYTICS_PERIODS,
  ANALYTICS_RANGES,
  type AnalyticsRange,
} from "@/lib/domain/analytics-ranges";
import type { RouterOutputs } from "@/trpc/react";
import { cn } from "@/lib/utils";

type OwnerDashboard = RouterOutputs["analytics"]["dashboard"];
export type DashboardData = Omit<OwnerDashboard, "summary"> & {
  summary: Omit<OwnerDashboard["summary"], "dailySeries">;
};

function Ring({
  rate,
  label,
  onClick,
}: {
  rate: number | null;
  label: string;
  onClick?: () => void;
}) {
  const color =
    rate === null ? "#64748b" : rate >= 80 ? "#10b981" : rate >= 50 ? "#f59e0b" : "var(--primary)";
  const body = (
    <>
      <span className="text-sm font-bold">{label}</span>
      <span className="relative flex h-16 w-16 items-center justify-center">
        <svg
          viewBox="0 0 64 64"
          className="absolute inset-0 h-full w-full -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx="32"
            cy="32"
            r="26"
            fill="none"
            stroke="currentColor"
            strokeOpacity=".1"
            strokeWidth="6"
          />
          <circle
            cx="32"
            cy="32"
            r="26"
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray={(rate ?? 0) + " 100"}
          />
        </svg>
        <span className="text-sm font-bold">{rate === null ? "–" : rate + "%"}</span>
      </span>
    </>
  );
  const cls =
    "flex min-w-0 flex-col items-center justify-center gap-2 rounded-2xl bg-card px-3 py-4";
  return onClick ? (
    <button
      type="button"
      className={cn(cls, "hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary")}
      onClick={onClick}
    >
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function lateThresholdLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [
    hours ? hours + (hours === 1 ? " hour" : " hours") : "",
    remainder ? remainder + (remainder === 1 ? " minute" : " minutes") : "",
  ].filter(Boolean).join(" ") || "0 minutes";
}
function Stat({
  label,
  value,
  percentage,
  color,
  icon: Icon,
  wide,
  detail,
  hint,
}: {
  label: string;
  value: number;
  percentage?: number;
  color: string;
  icon: typeof CheckCircle2;
  wide?: boolean;
  detail?: string;
  hint?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5",
        wide && "col-span-2",
      )}
    >
      <div className="flex items-center justify-between gap-2" style={{ color }}>
        <span
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: color + "20" }}
        >
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold">
          {detail ?? (percentage !== undefined ? percentage + "%" : "")}
        </span>
      </div>
      <p className="mt-4 text-3xl font-extrabold tracking-tight">{value.toLocaleString()}</p>
      <p className="mt-1 text-sm font-medium text-muted-foreground">{label}</p>
      {hint && <p className="mt-1 text-[11px] leading-snug text-muted-foreground" title="Current profile setting; older or manually marked doses may differ.">{hint}</p>}
    </div>
  );
}

export function AnalyticsDashboard({
  data,
  range,
  onRangeChange,
  profileName,
  actions,
  shared = false,
  onSelectDay,
  selectedDay,
  details,
}: {
  data: DashboardData;
  range: AnalyticsRange;
  onRangeChange: (range: AnalyticsRange) => void;
  profileName: string;
  actions?: React.ReactNode;
  shared?: boolean;
  onSelectDay?: (date: string) => void;
  selectedDay?: string;
  details?: React.ReactNode;
}) {
  const t = data.summary.totals;
  const decided = t.takenOnTime + t.takenLate + t.missed + t.overdue;
  const pct = (n: number, denominator = decided) =>
    denominator ? Math.floor((n * 100) / denominator) : 0;
  const allCount = t.totalLogged + t.pending;
  const since = data.firstDate
    ? new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(data.firstDate + "T12:00:00Z"))
    : null;
  const ringRate = decided ? data.summary.adherenceRate : null;
  return (
    <div className="mx-auto max-w-[1440px] space-y-4 sm:space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Medication Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {profileName}
            {shared ? " · Read-only report" : ""}
          </p>
        </div>
        {actions}
      </header>
      <section
        aria-label="Adherence by time period"
        className="rounded-3xl border border-border bg-card p-4 shadow-sm sm:p-6"
      >
        <div
          className="flex flex-wrap justify-center gap-2"
          role="group"
          aria-label="Analytics time range"
        >
          {ANALYTICS_RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => onRangeChange(r)}
              className={cn(
                "rounded-full px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                range === r
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              {ANALYTICS_LABELS[r]}
            </button>
          ))}
        </div>
        {range === "all" ? (
          <div className="mt-5 rounded-2xl bg-muted/50 p-4 sm:p-5">
            <h2 className="mb-4 text-center font-bold">Adherence by Time Period</h2>
            <div className="mx-auto grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
              {ANALYTICS_PERIODS.map((r) => (
                <Ring
                  key={r}
                  label={ANALYTICS_LABELS[r]}
                  rate={data.periods.find((p) => p.range === r)?.rate ?? null}
                  onClick={() => onRangeChange(r)}
                />
              ))}
            </div>
          </div>
        ) : (
          <div className="mt-5 flex justify-center rounded-2xl bg-muted/50 p-5">
            <Ring label={ANALYTICS_LABELS[range] + " adherence"} rate={ringRate} />
          </div>
        )}
        <div className="mt-4 text-center">
          <span className="inline-block rounded-full bg-primary/10 px-4 py-2 text-sm font-semibold text-primary">
            {since ? "Using Dozync since " + since : "No doses logged yet"}
          </span>
        </div>
      </section>
      <section aria-label="Dose outcomes" className="grid grid-cols-2 gap-3 sm:gap-4">
        <Stat
          label="Taken on Time"
          value={t.takenOnTime}
          percentage={pct(t.takenOnTime)}
          color="#10b981"
          icon={CheckCircle2}
        />
        <Stat
          label="Taken Late"
          hint={lateThresholdLabel(data.lateAfterMinutes) + " or more after schedule"}
          value={t.takenLate}
          percentage={pct(t.takenLate)}
          color="#f59e0b"
          icon={Hourglass}
        />
        <Stat
          label="Missed Doses"
          value={t.missed}
          percentage={pct(t.missed)}
          color="#ef4444"
          icon={AlarmClockOff}
        />
        <Stat
          label="Skipped Doses"
          value={t.skipped}
          percentage={pct(t.skipped, allCount)}
          color="#94a3b8"
          icon={Clock}
        />
        <Stat
          label="Total Doses Logged"
          value={allCount}
          detail={"Taken: " + (t.takenOnTime + t.takenLate)}
          color="#a78bfa"
          icon={Pill}
          wide
        />
      </section>
      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-bold">
          <TrendingUp className="h-5 w-5 text-primary" /> Weekly Adherence Trend
        </h2>
        <div className="mt-4 grid grid-cols-7 gap-2">
          {data.weekly.map((day) => {
            const date = new Date(day.date + "T12:00:00Z");
            const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(date);
            const fullDate = new Intl.DateTimeFormat("en-US", {
              weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
            }).format(date);
            const shortDate = (date.getUTCMonth() + 1) + "/" + date.getUTCDate();
            const label = fullDate + ": " + (day.rate === null ? "no recorded adherence" : day.rate + "% adherence");
            const content = (
              <>
                <span>{day.rate === null ? "-" : day.rate + "%"}</span>
                <div className="flex h-16 w-5 items-end overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div className="w-full rounded-full bg-success" style={{ height: (day.rate ?? 0) + "%" }} />
                </div>
                <span>{weekday}</span>
                <span className="text-[10px]">{shortDate}</span>
              </>
            );
            const className = "flex min-w-0 flex-col items-center gap-1 rounded-lg py-1 text-xs text-muted-foreground";
            return onSelectDay ? (
              <button key={day.date} type="button" title={fullDate} aria-label={label}
                aria-pressed={selectedDay === day.date} onClick={() => onSelectDay(day.date)}
                className={cn(className, "hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary",
                  selectedDay === day.date && "bg-primary/10 text-foreground")}>
                {content}
              </button>
            ) : <div key={day.date} className={className} aria-label={label}>{content}</div>;
          })}
        </div>
      </section>
      {details}
      {data.summary.perMedicine.length > 0 && (
        <section className="space-y-4 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h2 className="font-bold">Per-Medication Adherence</h2>
          {data.summary.perMedicine.map((med) => (
            <div key={med.medicineId} className="space-y-2">
              <div className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {med.medicationName}
                </span>
                <span className="text-muted-foreground">
                  {med.taken} taken · {med.missed} missed · {med.skipped} skipped ·{" "}
                  {med.adherenceRate}%
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{ width: med.adherenceRate + "%", backgroundColor: med.pillColor }}
                />
              </div>
            </div>
          ))}
        </section>
      )}
      <p className="text-right text-xs text-muted-foreground">
        Updates automatically while this page is open. Time zone: {data.timeZone}.
      </p>
    </div>
  );
}
