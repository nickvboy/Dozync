export const ANALYTICS_REFRESH_MS = 15_000;
export const ANALYTICS_RANGES = ["7d", "30d", "6m", "12m", "total", "all"] as const;
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];
export const ANALYTICS_PERIODS = ["7d", "30d", "6m", "12m"] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];
export const ANALYTICS_LABELS: Record<AnalyticsRange, string> = {
  "7d": "7 Days", "30d": "30 Days", "6m": "6 Months", "12m": "12 Months",
  total: "Total", all: "All",
};

// Calendar subtraction clamps month ends, matching LocalDate.minusMonths on Android.
export function analyticsStartDate(today: string, range: AnalyticsRange | "90d"): string {
  if (range === "all" || range === "total") return "0001-01-01";
  const date = new Date(today + "T00:00:00Z");
  if (range === "7d" || range === "30d" || range === "90d") {
    date.setUTCDate(date.getUTCDate() - ({ "7d": 6, "30d": 29, "90d": 89 }[range]));
  } else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - (range === "6m" ? 6 : 12));
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, last));
  }
  return date.toISOString().slice(0, 10);
}

export function dateInTimeZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value;
  return get("year") + "-" + get("month") + "-" + get("day");
}
