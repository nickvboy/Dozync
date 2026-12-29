"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ColumnDef,
  type SortingState,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowUpDown,
  Calendar,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import {
  MEDICATION_STATUSES,
  VERIFICATION_SOURCE_LABELS,
  type DosageUnit,
  type MedicationStatus,
  type PillShape,
  type VerificationSource,
} from "@/lib/domain/constants";
import {
  addDaysToIsoDate,
  daysInMonth,
  formatDosageDisplay,
  formatIsoDate,
  formatTimeDisplay,
  isoDayOfWeek,
  parseIsoDateParts,
} from "@/lib/domain/recurrence";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PillVisual } from "@/components/ui/pill-visual";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { api, type RouterOutputs } from "@/trpc/react";

function todayIsoLocal(): string {
  const n = new Date();
  return formatIsoDate(n.getFullYear(), n.getMonth() + 1, n.getDate());
}

function statusBadgeVariant(status: MedicationStatus) {
  switch (status) {
    case "TAKEN_ON_TIME":
      return "success" as const;
    case "TAKEN_LATE":
      return "warning" as const;
    case "MISSED":
      return "destructive" as const;
    case "SKIPPED":
      return "skipped" as const;
    default:
      return "default" as const;
  }
}

function statusLabel(status: MedicationStatus): string {
  switch (status) {
    case "TAKEN_ON_TIME":
      return "Taken";
    case "TAKEN_LATE":
      return "Taken Late";
    case "MISSED":
      return "Missed";
    case "SKIPPED":
      return "Skipped";
    default:
      return "Pending";
  }
}

type HistoryRow = RouterOutputs["schedule"]["listHistory"][number];

export function ScheduleView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const today = React.useMemo(() => todayIsoLocal(), []);
  const timezoneId = React.useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    [],
  );

  const selectedDate = searchParams.get("date") ?? today;
  const calendarMode = searchParams.get("mode") === "month" ? "month" : "week";
  const statusFilter = (searchParams.get("status") ?? "ALL") as "ALL" | MedicationStatus;

  const [historySearch, setHistorySearch] = React.useState("");
  const [sorting, setSorting] = React.useState<SortingState>([]);

  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const { rangeStart, rangeEnd, calendarDays } = React.useMemo(() => {
    const parts = parseIsoDateParts(selectedDate);
    if (calendarMode === "month") {
      const firstOfMonth = formatIsoDate(parts.year, parts.month, 1);
      const lastDay = daysInMonth(parts.year, parts.month);
      const lastOfMonth = formatIsoDate(parts.year, parts.month, lastDay);
      const leadingOffset = isoDayOfWeek(firstOfMonth) - 1;
      const gridStart = addDaysToIsoDate(firstOfMonth, -leadingOffset);
      const totalCells = Math.ceil((leadingOffset + lastDay) / 7) * 7;
      const days = Array.from({ length: totalCells }, (_, i) => addDaysToIsoDate(gridStart, i));
      return { rangeStart: firstOfMonth, rangeEnd: lastOfMonth, calendarDays: days };
    } else {
      const mondayOffset = isoDayOfWeek(selectedDate) - 1;
      const weekStart = addDaysToIsoDate(selectedDate, -mondayOffset);
      const weekEnd = addDaysToIsoDate(weekStart, 6);
      const days = Array.from({ length: 7 }, (_, i) => addDaysToIsoDate(weekStart, i));
      return { rangeStart: weekStart, rangeEnd: weekEnd, calendarDays: days };
    }
  }, [selectedDate, calendarMode]);

  const scheduleRangeQuery = api.schedule.getRange.useQuery(
    {
      profileId: activeProfile?.profileId ?? "",
      startDate: rangeStart,
      endDate: rangeEnd,
    },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const historyQuery = api.schedule.listHistory.useQuery(
    {
      profileId: activeProfile?.profileId,
      status: statusFilter === "ALL" ? undefined : statusFilter,
      search: historySearch.trim() || undefined,
      limit: 150,
    },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const logActionMutation = api.schedule.logAction.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.schedule.invalidate(),
        utils.medication.invalidate(),
        utils.analytics.invalidate(),
      ]);
      toast.success("Schedule updated");
    },
    onError: (err) => toast.error(err.message),
  });

  const scheduleRangeItems = scheduleRangeQuery.data;
  const entriesByDate = React.useMemo(() => {
    const map = new Map<string, NonNullable<typeof scheduleRangeItems>>();
    for (const item of scheduleRangeItems ?? []) {
      const dayKey = item.scheduledLocalDateTime.slice(0, 10);
      const list = map.get(dayKey) ?? [];
      list.push(item);
      map.set(dayKey, list);
    }
    return map;
  }, [scheduleRangeItems]);

  const selectedDayEntries = entriesByDate.get(selectedDate) ?? [];

  const updateQuery = (patch: Record<string, string>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === "ALL") next.delete(k);
      else next.set(k, v);
    }
    router.replace(`/schedule?${next.toString()}`);
  };

  const shiftPeriod = (direction: -1 | 1) => {
    if (calendarMode === "week") {
      updateQuery({ date: addDaysToIsoDate(selectedDate, direction * 7) });
    } else {
      const parts = parseIsoDateParts(selectedDate);
      const shifted = new Date(Date.UTC(parts.year, parts.month - 1 + direction, 1));
      updateQuery({
        date: formatIsoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, 1),
      });
    }
  };

  const exportCsv = () => {
    const rows = historyQuery.data ?? [];
    const header = [
      "Scheduled",
      "Medication",
      "Dosage",
      "Status",
      "TakenAtLocal",
      "Verification",
      "SkipReason",
      "Notes",
    ];
    const csvLines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.scheduledLocalDateTime,
          `"${r.medicationName.replaceAll('"', '""')}"`,
          `"${formatDosageDisplay(r.dosage, r.dosageUnit)}"`,
          r.status,
          r.takenAtLocal ?? "",
          r.verificationSource,
          `"${(r.skipReason ?? "").replaceAll('"', '""')}"`,
          `"${(r.doseNotes ?? "").replaceAll('"', '""')}"`,
        ].join(","),
      ),
    ];
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dozync-dose-history-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported dose history CSV");
  };

  const columns = React.useMemo<ColumnDef<HistoryRow>[]>(
    () => [
      {
        accessorKey: "scheduledLocalDateTime",
        header: ({ column }) => (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-3"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Scheduled
            <ArrowUpDown className="h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => {
          const dt = row.original.scheduledLocalDateTime;
          return (
            <div>
              <p className="font-medium">{dt.slice(0, 10)}</p>
              <p className="text-xs text-muted-foreground">
                {formatTimeDisplay(
                  dt.slice(11, 16),
                  (activeProfile?.timeFormat as "SYSTEM" | "HOUR_12" | "HOUR_24") ?? "HOUR_12",
                )}
              </p>
            </div>
          );
        },
      },
      {
        accessorKey: "medicationName",
        header: "Medication",
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            <PillVisual
              shape={row.original.pillShape as PillShape}
              color={row.original.pillColor}
              size={34}
            />
            <div>
              <p className="font-semibold">{row.original.medicationName}</p>
              <p className="text-xs text-muted-foreground">
                {formatDosageDisplay(row.original.dosage, row.original.dosageUnit as DosageUnit)}
              </p>
            </div>
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => (
          <Badge variant={statusBadgeVariant(row.original.status)}>
            {statusLabel(row.original.status)}
          </Badge>
        ),
      },
      {
        accessorKey: "verificationSource",
        header: "Origin & Verification",
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground">
            {VERIFICATION_SOURCE_LABELS[row.original.verificationSource as VerificationSource] ??
              row.original.verificationSource}
          </span>
        ),
      },
      {
        id: "details",
        header: "Notes / Skip Reason",
        cell: ({ row }) => (
          <div className="max-w-[220px] truncate text-xs text-muted-foreground">
            {row.original.skipReason
              ? `Skip: ${row.original.skipReason}`
              : row.original.doseNotes || "—"}
          </div>
        ),
      },
    ],
    [activeProfile?.timeFormat],
  );

  const historyTable = useReactTable({
    data: historyQuery.data ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  if (profilesQuery.isLoading) {
    return <Skeleton className="h-72 w-full rounded-2xl" />;
  }

  const currentParts = parseIsoDateParts(selectedDate);
  const monthHeading = new Date(
    Date.UTC(currentParts.year, currentParts.month - 1, 15),
  ).toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Schedule & Dose History</h1>
          <p className="text-sm text-muted-foreground">
            Inspect daily adherence on the calendar and audit full synced dose logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => updateQuery({ date: today })}>
            Jump to Today
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => updateQuery({ mode: calendarMode === "week" ? "month" : "week" })}
          >
            {calendarMode === "week" ? (
              <>
                <Calendar className="h-4 w-4" /> Month View
              </>
            ) : (
              <>
                <CalendarDays className="h-4 w-4" /> Week Strip
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Calendar Card */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <CardTitle>{monthHeading}</CardTitle>
          <div className="flex items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              onClick={() => shiftPeriod(-1)}
              aria-label="Previous period"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => shiftPeriod(1)}
              aria-label="Next period"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-7 gap-1.5 text-center text-xs font-semibold text-muted-foreground pb-2">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {calendarDays.map((day) => {
              const items = entriesByDate.get(day) ?? [];
              const isSelected = day === selectedDate;
              const isToday = day === today;
              const inDisplayedMonth =
                parseIsoDateParts(day).month === currentParts.month || calendarMode === "week";

              const hasTaken = items.some(
                (i) => i.status === "TAKEN_ON_TIME" || i.status === "TAKEN_LATE",
              );
              const hasMissed = items.some((i) => i.status === "MISSED");
              const hasPending = items.some((i) => i.status === "PENDING");

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => updateQuery({ date: day })}
                  className={`flex flex-col items-center justify-center rounded-xl border py-2.5 text-sm transition-colors cursor-pointer ${
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground font-bold shadow-xs"
                      : isToday
                        ? "border-primary/60 bg-primary-container/60 text-primary-container-foreground font-semibold"
                        : "border-border/70 bg-card hover:bg-muted"
                  } ${!inDisplayedMonth ? "opacity-40" : ""}`}
                >
                  <span>{parseIsoDateParts(day).day}</span>
                  <div className="mt-1 flex h-1.5 items-center gap-0.5">
                    {hasTaken ? (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-primary-foreground" : "bg-success"}`}
                      />
                    ) : null}
                    {hasMissed ? <span className="h-1.5 w-1.5 rounded-full bg-destructive" /> : null}
                    {hasPending && !hasTaken && !hasMissed ? (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-primary-foreground/70" : "bg-primary"}`}
                      />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Selected Day Doses */}
      <Card>
        <CardHeader>
          <CardTitle>Doses for {selectedDate}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {selectedDayEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No doses scheduled on {selectedDate}.</p>
          ) : (
            selectedDayEntries.map((item) => (
              <div
                key={item.entryId}
                className="flex flex-col gap-3 rounded-xl border border-border p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-3">
                  <PillVisual shape={item.pillShape} color={item.pillColor} size={42} />
                  <div>
                    <p className="font-bold text-foreground">{item.medicationName}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatTimeDisplay(
                        item.scheduledLocalDateTime.slice(11, 16),
                        (activeProfile?.timeFormat as "SYSTEM" | "HOUR_12" | "HOUR_24") ?? "HOUR_12",
                      )}{" "}
                      · {formatDosageDisplay(item.dosage, item.dosageUnit)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Badge variant={statusBadgeVariant(item.status)}>
                    {statusLabel(item.status)}
                  </Badge>
                  {item.status === "PENDING" || item.status === "MISSED" ? (
                    <Button
                      size="sm"
                      disabled={logActionMutation.isPending}
                      onClick={() =>
                        logActionMutation.mutate({
                          entryId: item.entryId,
                          profileId: item.profileId,
                          medicineId: item.medicineId,
                          scheduledLocalDateTime: item.scheduledLocalDateTime,
                          timezoneId,
                          status: "TAKEN_ON_TIME",
                          takenAtUtc: new Date().toISOString(),
                          takenAtLocal: item.scheduledLocalDateTime,
                          dosage: item.dosage,
                        })
                      }
                    >
                      Mark Taken
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Persisted Dose History Table (TanStack Table) */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>Dose History Log</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-52">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Filter history..."
                className="pl-9"
              />
            </div>
            <Select
              value={statusFilter}
              onValueChange={(v) => updateQuery({ status: v })}
            >
              <SelectTrigger className="w-40">
                <SelectValue placeholder="All statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                {MEDICATION_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {statusLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={exportCsv}>
              <Download className="h-4 w-4" />
              CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Table>
            <TableHeader>
              {historyTable.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead key={header.id}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {historyTable.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="py-8 text-center text-muted-foreground">
                    No recorded dose history matches this filter.
                  </TableCell>
                </TableRow>
              ) : (
                historyTable.getRowModel().rows.map((row) => (
                  <TableRow key={row.id}>
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Page {historyTable.getState().pagination.pageIndex + 1} of{" "}
              {Math.max(1, historyTable.getPageCount())}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => historyTable.previousPage()}
                disabled={!historyTable.getCanPreviousPage()}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => historyTable.nextPage()}
                disabled={!historyTable.getCanNextPage()}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
