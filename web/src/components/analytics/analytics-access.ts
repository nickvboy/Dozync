"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api, type RouterOutputs } from "@/trpc/react";
import { ANALYTICS_REFRESH_MS } from "@/lib/domain/analytics-ranges";

export type AnalyticsAccess =
  | { kind: "owner"; profileId: string }
  | { kind: "shared"; token: string; onUnavailable: () => void };
type CalendarPage = RouterOutputs["analytics"]["calendarMonth"];
type DayPage = RouterOutputs["analytics"]["dayDetails"];

class ShareUnavailable extends Error {}
async function readSharedWidget<T>(
  access: Extract<AnalyticsAccess, { kind: "shared" }>,
  input: { kind: "calendar"; month: string } | { kind: "day"; date: string; cursor: number },
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/share/analytics/widgets", {
    method: "POST", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: access.token, ...input }), signal,
  });
  if (response.status === 400 || response.status === 404) {
    access.onUnavailable();
    throw new ShareUnavailable();
  }
  if (!response.ok) throw new Error("Could not refresh this widget.");
  return response.json() as Promise<T>;
}

export function useDoseCalendar(access: AnalyticsAccess, month: string, timeZone: string) {
  const owner = api.analytics.calendarMonth.useQuery(
    { profileId: access.kind === "owner" ? access.profileId : "", month, timeZone },
    { enabled: access.kind === "owner", staleTime: ANALYTICS_REFRESH_MS, refetchInterval: ANALYTICS_REFRESH_MS },
  );
  const shared = useQuery({
    queryKey: ["shared-dose-calendar", access.kind === "shared" ? access.token : "", month],
    queryFn: ({ signal }) => {
      if (access.kind !== "shared") throw new ShareUnavailable();
      return readSharedWidget<CalendarPage>(access, { kind: "calendar", month }, signal);
    },
    enabled: access.kind === "shared", gcTime: 0, staleTime: ANALYTICS_REFRESH_MS,
    refetchInterval: ANALYTICS_REFRESH_MS, refetchIntervalInBackground: true,
    retry: (n, error) => !(error instanceof ShareUnavailable) && n < 2,
  });
  const query = access.kind === "owner" ? owner : shared;
  return { data: query.isError ? undefined : query.data, isError: query.isError,
    refetch: () => query.refetch() };
}

export function useDoseDay(access: AnalyticsAccess, date: string, timeZone: string) {
  const owner = api.analytics.dayDetails.useInfiniteQuery(
    { profileId: access.kind === "owner" ? access.profileId : "", date, timeZone },
    { enabled: access.kind === "owner", getNextPageParam: (p) => p.nextCursor ?? undefined,
      staleTime: ANALYTICS_REFRESH_MS, refetchInterval: ANALYTICS_REFRESH_MS },
  );
  const shared = useInfiniteQuery({
    queryKey: ["shared-dose-day", access.kind === "shared" ? access.token : "", date],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      if (access.kind !== "shared") throw new ShareUnavailable();
      return readSharedWidget<DayPage>(access, { kind: "day", date, cursor: pageParam }, signal);
    },
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled: access.kind === "shared", gcTime: 0, staleTime: ANALYTICS_REFRESH_MS,
    refetchInterval: ANALYTICS_REFRESH_MS, refetchIntervalInBackground: true,
    retry: (n, error) => !(error instanceof ShareUnavailable) && n < 2,
  });
  const query = access.kind === "owner" ? owner : shared;
  return {
    data: query.isError ? undefined : query.data, isLoading: query.isLoading, isError: query.isError,
    hasNextPage: query.hasNextPage, isFetchingNextPage: query.isFetchingNextPage,
    refetch: () => query.refetch(), fetchNextPage: () => query.fetchNextPage(),
  };
}