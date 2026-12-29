"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CheckCircle2, Flame, LineChart, Printer, XCircle } from "lucide-react";
import { formatIsoDate } from "@/lib/domain/recurrence";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { api } from "@/trpc/react";

type RangeOption = "7d" | "30d" | "90d" | "all";

export function AnalyticsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rangeParam = (searchParams.get("range") ?? "30d") as RangeOption;
  const range: RangeOption = ["7d", "30d", "90d", "all"].includes(rangeParam) ? rangeParam : "30d";

  const todayIso = React.useMemo(() => {
    const n = new Date();
    return formatIsoDate(n.getFullYear(), n.getMonth() + 1, n.getDate());
  }, []);

  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const analyticsQuery = api.analytics.summary.useQuery(
    { profileId: activeProfile?.profileId ?? "", range, todayIso },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  if (profilesQuery.isLoading || analyticsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  }

  const data = analyticsQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Adherence Analytics</h1>
          <p className="text-sm text-muted-foreground">
            Clinical adherence insights for {activeProfile?.fullName ?? "your profile"}. Skipped
            doses with clinical reasons do not penalize adherence.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={range} onValueChange={(v) => router.replace(`/analytics?range=${v}`)}>
            <TabsList>
              <TabsTrigger value="7d">7d</TabsTrigger>
              <TabsTrigger value="30d">30d</TabsTrigger>
              <TabsTrigger value="90d">90d</TabsTrigger>
              <TabsTrigger value="all">All</TabsTrigger>
            </TabsList>
          </Tabs>

          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="h-4 w-4" />
            Print Report
          </Button>
        </div>
      </div>

      {!data || data.totals.totalLogged === 0 ? (
        <EmptyState
          icon={<LineChart className="h-7 w-7" />}
          title="No logged doses in this timeframe"
          description="Mark doses taken or skipped on Today or sync your Android history to generate adherence charts."
        />
      ) : (
        <>
          {/* Summary KPIs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="pt-5">
                <p className="text-xs font-medium text-muted-foreground">Adherence Rate</p>
                <p className="mt-1 text-3xl font-bold text-primary">{data.adherenceRate}%</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {data.totals.takenOnTime + data.totals.takenLate} taken · {data.totals.missed}{" "}
                  missed
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-center justify-between pt-5">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Current Streak</p>
                  <p className="mt-1 text-3xl font-bold">{data.currentStreak}d</p>
                  <p className="mt-1 text-xs text-muted-foreground">Consecutive zero-miss days</p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-warning-container text-warning-container-foreground">
                  <Flame className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-center justify-between pt-5">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Taken On Time / Late</p>
                  <p className="mt-1 text-3xl font-bold">
                    {data.totals.takenOnTime}
                    <span className="text-base font-medium text-muted-foreground">
                      {" "}
                      / {data.totals.takenLate}
                    </span>
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-success-container text-success-container-foreground">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="flex items-center justify-between pt-5">
                <div>
                  <p className="text-xs font-medium text-muted-foreground">Missed / Skipped</p>
                  <p className="mt-1 text-3xl font-bold">
                    {data.totals.missed}
                    <span className="text-base font-medium text-muted-foreground">
                      {" "}
                      / {data.totals.skipped}
                    </span>
                  </p>
                </div>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-destructive-container text-destructive-container-foreground">
                  <XCircle className="h-5 w-5" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts Grid */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Daily Adherence Trend (%)</CardTitle>
                <CardDescription>Percentage of scheduled doses taken each day.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.dailySeries}>
                      <defs>
                        <linearGradient id="dozyncAdherenceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="var(--chart-4)" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="var(--chart-4)" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                        tickFormatter={(d: string) => d.slice(5)}
                      />
                      <YAxis
                        domain={[0, 100]}
                        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                        tickFormatter={(v: number) => `${v}%`}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--card)",
                          borderColor: "var(--border)",
                          borderRadius: "12px",
                          color: "var(--card-foreground)",
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="adherencePct"
                        name="Adherence %"
                        stroke="var(--chart-4)"
                        strokeWidth={2.5}
                        fill="url(#dozyncAdherenceFill)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Daily Dose Outcome Breakdown</CardTitle>
                <CardDescription>On-time, late, missed, and clinically skipped counts.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                        tickFormatter={(d: string) => d.slice(5)}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--card)",
                          borderColor: "var(--border)",
                          borderRadius: "12px",
                          color: "var(--card-foreground)",
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey="takenOnTime" stackId="a" name="On Time" fill="var(--chart-1)" radius={[0, 0, 0, 0]} />
                      <Bar dataKey="takenLate" stackId="a" name="Late" fill="var(--chart-2)" />
                      <Bar dataKey="missed" stackId="a" name="Missed" fill="var(--chart-3)" />
                      <Bar dataKey="skipped" stackId="a" name="Skipped" fill="var(--chart-5)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Per-Medication Breakdown */}
          <Card>
            <CardHeader>
              <CardTitle>Per-Medication Adherence</CardTitle>
              <CardDescription>Ordered to surface medications that need extra attention first.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.perMedicine.map((med) => (
                <div key={med.medicineId} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2 font-semibold">
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: med.pillColor }}
                      />
                      <span>{med.medicationName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        {med.taken} taken · {med.missed} missed · {med.skipped} skipped
                      </span>
                      <Badge
                        variant={
                          med.adherenceRate >= 85
                            ? "success"
                            : med.adherenceRate >= 65
                              ? "warning"
                              : "destructive"
                        }
                      >
                        {med.adherenceRate}%
                      </Badge>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${med.adherenceRate}%`,
                        backgroundColor: med.pillColor,
                      }}
                    />
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
