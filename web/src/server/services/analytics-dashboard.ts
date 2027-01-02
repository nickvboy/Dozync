import "server-only";
import {
  ANALYTICS_PERIODS,
  analyticsStartDate,
  type AnalyticsRange,
} from "@/lib/domain/analytics-ranges";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/server/db";
import { DomainError } from "./account-service";
import { getAnalyticsSummary } from "./medication-service";

export async function getAnalyticsDashboard(
  accountId: string,
  profileId: string,
  range: AnalyticsRange,
  timeZone: string,
  now = new Date(),
) {
  const profile = await getDb().query.patientProfiles.findFirst({
    where: and(
      eq(schema.patientProfiles.accountId, accountId),
      eq(schema.patientProfiles.profileId, profileId),
      isNull(schema.patientProfiles.deletedAt),
    ),
    columns: { considerMissedAfter: true, considerLateAfter: true },
  });
  if (!profile) throw new DomainError("NOT_FOUND", "Requested profile not found.");
  const asOfLocal = new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .format(now)
    .replace(" ", "T");
  const todayIso = asOfLocal.slice(0, 10);
  const scoped = {
    profileId,
    todayIso,
    asOfLocal,
    missedAfterMinutes:
      profile.considerMissedAfter > 0 && profile.considerMissedAfter < 15
        ? profile.considerMissedAfter * 60
        : profile.considerMissedAfter,
  };
  const [all, selected] = await Promise.all([
    getAnalyticsSummary(accountId, { ...scoped, range: "all" }),
    range === "all" || range === "total"
      ? null
      : getAnalyticsSummary(accountId, { ...scoped, range }),
  ]);
  const summary = selected ?? all;
  const periods = ANALYTICS_PERIODS.map((period) => {
    const start = analyticsStartDate(todayIso, period);
    const rows = all.dailySeries.filter((d) => d.date >= start && d.date <= todayIso);
    const taken = rows.reduce((n, d) => n + d.takenOnTime + d.takenLate, 0);
    const missed = rows.reduce((n, d) => n + d.missed + d.overdue, 0);
    const decided = taken + missed;
    return { range: period, rate: decided ? Math.floor((taken / decided) * 100) : null };
  });
  const weekly = Array.from({ length: 7 }, (_, index) => {
    const date = analyticsStartDate(todayIso, "7d");
    const d = new Date(date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + index);
    const key = d.toISOString().slice(0, 10);
    const row = all.dailySeries.find((item) => item.date === key);
    const decided = row ? row.takenOnTime + row.takenLate + row.missed + row.overdue : 0;
    return {
      date: key,
      rate: row && decided ? Math.floor(((row.takenOnTime + row.takenLate) * 100) / decided) : null,
    };
  });
  return {
    range,
    summary,
    periods,
    weekly,
    firstDate: all.dailySeries[0]?.date ?? null,
    updatedAt: now.toISOString(),
    timeZone,
    lateAfterMinutes: profile.considerLateAfter > 0 && profile.considerLateAfter < 15
      ? profile.considerLateAfter * 60 : profile.considerLateAfter,
  };
}
