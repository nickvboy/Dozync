"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { type DashboardData } from "./dashboard-content";
import { AnalyticsWorkspace } from "./analytics-workspace";
import { ANALYTICS_REFRESH_MS, type AnalyticsRange } from "@/lib/domain/analytics-ranges";
import { Skeleton } from "@/components/ui/skeleton";

class UnavailableLink extends Error {}
type SharedDashboard = DashboardData & { profileName: string };

export function SharedAnalyticsView({ token }: { token: string }) {
  const [range, setRange] = React.useState<AnalyticsRange>("all");
  const [unavailable, setUnavailable] = React.useState(false);
  const markUnavailable = React.useCallback(() => setUnavailable(true), []);
  const query = useQuery({
    enabled: !unavailable,
    gcTime: 0,
    queryKey: ["shared-analytics", token, range],
    queryFn: async ({ signal }): Promise<SharedDashboard> => {
      const response = await fetch("/api/share/analytics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, range }),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal,
      });
      if (response.status === 404 || response.status === 400) {
        setUnavailable(true);
        throw new UnavailableLink();
      }
      if (!response.ok) throw new Error("Could not refresh the report.");
      return response.json() as Promise<SharedDashboard>;
    },
    retry: (count, error) => !(error instanceof UnavailableLink) && count < 2,
    refetchInterval: (q) =>
      q.state.error instanceof UnavailableLink ? false : ANALYTICS_REFRESH_MS,
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  return (
    <main className="min-h-screen bg-background px-4 py-6 text-foreground sm:px-8 lg:px-12 lg:py-10">
      {unavailable || query.error instanceof UnavailableLink ? (
        <div className="mx-auto max-w-xl rounded-2xl bg-card p-6">
          <h1 className="text-xl font-bold">Share link unavailable</h1>
          <p className="mt-2 text-muted-foreground">
            This link may have been revoked or is invalid. Ask the profile owner for a new link.
          </p>
        </div>
      ) : query.isLoading ? (
        <Skeleton className="h-72 rounded-2xl" />
      ) : query.isError ? (
        <div role="alert">
          Could not refresh the report.{" "}
          <button className="underline" onClick={() => query.refetch()}>
            Try again
          </button>
        </div>
      ) : query.data ? (
        <AnalyticsWorkspace
          data={query.data}
          range={range}
          onRangeChange={setRange}
          profileName={query.data.profileName}
          access={{ kind: "shared", token, onUnavailable: markUnavailable }}
          shared
        />
      ) : null}
    </main>
  );
}
