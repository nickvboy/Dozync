"use client";

import * as React from "react";
import { AnalyticsDashboard } from "./dashboard-content";
import { AnalyticsShareControl } from "./share-control";
import { DoseDayDetails } from "./dose-day-details";
import { Skeleton } from "@/components/ui/skeleton";
import { ANALYTICS_REFRESH_MS, dateInTimeZone, type AnalyticsRange } from "@/lib/domain/analytics-ranges";
import { api } from "@/trpc/react";

export function AnalyticsView() {
  const profiles = api.profile.list.useQuery();
  const [chosen, setChosen] = React.useState("");
  const [range, setRange] = React.useState<AnalyticsRange>("all");
  const [detailDay, setDetailDay] = React.useState("");
  const profile =
    profiles.data?.find((p) => p.profileId === chosen) ??
    profiles.data?.find((p) => p.isCurrentUser) ??
    profiles.data?.[0];
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const query = api.analytics.dashboard.useQuery(
    { profileId: profile?.profileId ?? "", range, timeZone: zone },
    {
      enabled: Boolean(profile),
      refetchInterval: ANALYTICS_REFRESH_MS,
      refetchIntervalInBackground: true,
      staleTime: 0,
    },
  );
  if (profiles.isLoading || (profile && query.isLoading))
    return <Skeleton className="h-72 rounded-2xl" />;
  if (profiles.isError || query.isError)
    return <p role="alert">Could not load analytics. Please refresh to try again.</p>;
  if (!profile || !query.data) return <p>No profile is available for analytics yet.</p>;

  const today = dateInTimeZone(new Date(query.data.updatedAt), zone);
  const selectedDay = detailDay || today;

  const actions = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {profiles.data && profiles.data.length > 1 && (
        <select
          aria-label="Analytics profile"
          className="max-w-full rounded-xl border border-border bg-card px-3 py-2 text-sm"
          value={profile.profileId}
          onChange={(e) => setChosen(e.target.value)}
        >
          {profiles.data.map((p) => (
            <option key={p.profileId} value={p.profileId}>
              {p.fullName}
            </option>
          ))}
        </select>
      )}
      <AnalyticsShareControl key={profile.profileId} profileId={profile.profileId} />
    </div>
  );
  return (
    <AnalyticsDashboard
      data={query.data}
      range={range}
      onRangeChange={setRange}
      profileName={profile.fullName}
      actions={actions}
      selectedDay={selectedDay}
      onSelectDay={(day) => {
        setDetailDay(day);
        document.getElementById("dose-day-details")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
      details={<DoseDayDetails key={profile.profileId} profileId={profile.profileId}
        date={selectedDay} today={today} timeZone={zone} onDateChange={setDetailDay} />}
    />
  );
}
