"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Info,
  List,
  Pill,
  Plus,
  RotateCcw,
  ShieldCheck,
  SkipForward,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import {
  CLINICAL_SKIP_REASONS,
  DOSE_NOTE_SUGGESTIONS,
  VERIFICATION_SOURCE_LABELS,
  type DosageUnit,
  type PillShape,
  type VerificationSource,
} from "@/lib/domain/constants";
import {
  formatDosageDisplay,
  formatIsoDate,
  formatStockQuantity,
  formatTimeDisplay,
  normalizeLateOrMissedMinutes,
} from "@/lib/domain/recurrence";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PillVisual } from "@/components/ui/pill-visual";
import { DosePhotoThumbnail } from "@/components/dose-photo-thumbnail";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/trpc/react";
import type { HydratedScheduleItem } from "@/server/services/medication-service";

function getLocalTodayIso(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function getLocalNowHHmm(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

export function TodayDashboard() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const todayIso = React.useMemo(() => getLocalTodayIso(), []);
  const timezoneId = React.useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    [],
  );

  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const viewParam = searchParams.get("view");
  const isTimelineView =
    viewParam === "timeline"
      ? true
      : viewParam === "cards"
        ? false
        : (activeProfile?.timelineModeEnabled ?? false);

  const scheduleQuery = api.schedule.getRange.useQuery(
    {
      profileId: activeProfile?.profileId ?? "",
      startDate: todayIso,
      endDate: todayIso,
    },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const medicinesQuery = api.medication.list.useQuery(
    { profileId: activeProfile?.profileId, includeArchived: false },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const analyticsQuery = api.analytics.summary.useQuery(
    { profileId: activeProfile?.profileId ?? "", range: "30d", todayIso },
    { enabled: Boolean(activeProfile?.profileId) },
  );

  const [collapsedSlots, setCollapsedSlots] = React.useState<Record<string, boolean>>({});
  const [skipTarget, setSkipTarget] = React.useState<HydratedScheduleItem | null>(null);
  const [skipReason, setSkipReason] = React.useState<string>(CLINICAL_SKIP_REASONS[0]);
  const [noteTarget, setNoteTarget] = React.useState<HydratedScheduleItem | null>(null);
  const [noteDraft, setNoteDraft] = React.useState("");
  const [customTimeTarget, setCustomTimeTarget] = React.useState<HydratedScheduleItem | null>(null);
  const [customTimeValue, setCustomTimeValue] = React.useState(getLocalNowHHmm());
  const [undoTarget, setUndoTarget] = React.useState<HydratedScheduleItem | null>(null);

  const logActionMutation = api.schedule.logAction.useMutation({
    onSuccess: async (_data, variables) => {
      await Promise.all([
        utils.schedule.invalidate(),
        utils.medication.invalidate(),
        utils.analytics.invalidate(),
      ]);
      const actionLabel =
        variables.status === "TAKEN_ON_TIME"
          ? "Dose marked as taken"
          : variables.status === "TAKEN_LATE"
            ? "Dose marked as taken late"
            : variables.status === "SKIPPED"
              ? "Dose marked as skipped"
              : "Dose reverted to pending";
      toast.success(actionLabel);
    },
    onError: (err) => {
      toast.error(err.message || "Could not save dose update");
    },
  });

  if (profilesQuery.isLoading || (activeProfile && scheduleQuery.isLoading)) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  }

  if (!activeProfile) {
    return (
      <EmptyState
        icon={<Pill className="h-7 w-7" />}
        title="No profile found"
        description="Create your first medication profile to start tracking schedules and adherence."
        action={
          <Button asChild>
            <Link href="/profiles">Create profile</Link>
          </Button>
        }
      />
    );
  }

  const todayItems = scheduleQuery.data ?? [];
  const prnMeds = (medicinesQuery.data ?? []).filter((m) => m.frequency.pattern === "AS_NEEDED");
  const lowStockCount = (medicinesQuery.data ?? []).filter((m) => m.lowStock).length;

  const lateAfterMins = normalizeLateOrMissedMinutes(activeProfile.considerLateAfter);
  const missedAfterMins = normalizeLateOrMissedMinutes(activeProfile.considerMissedAfter);
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

  const scheduledSlots = todayItems.filter((item) => !item.isPrn);
  const groupedByTime = scheduledSlots.reduce<Record<string, HydratedScheduleItem[]>>((acc, item) => {
    const slotKey = item.scheduledLocalDateTime.slice(11, 16);
    const list = acc[slotKey] ?? [];
    list.push(item);
    acc[slotKey] = list;
    return acc;
  }, {});

  const sortedSlotKeys = Object.keys(groupedByTime).sort();
  const takenTodayCount = scheduledSlots.filter(
    (s) => s.status === "TAKEN_ON_TIME" || s.status === "TAKEN_LATE",
  ).length;
  const remainingTodayCount = scheduledSlots.filter((s) => s.status === "PENDING").length;

  const handleTake = (item: HydratedScheduleItem, isLate: boolean, overrideHHmm?: string) => {
    const nowTime = overrideHHmm ?? getLocalNowHHmm();
    logActionMutation.mutate({
      entryId: item.entryId,
      profileId: item.profileId,
      medicineId: item.medicineId,
      scheduledLocalDateTime: item.scheduledLocalDateTime,
      timezoneId,
      status: isLate ? "TAKEN_LATE" : "TAKEN_ON_TIME",
      takenAtUtc: new Date().toISOString(),
      takenAtLocal: `${todayIso}T${nowTime}`,
      dosage: item.dosage,
      doseNotes: item.doseNotes,
    });
  };

  const handleLogPrn = (med: NonNullable<typeof medicinesQuery.data>[number]) => {
    const nowHHmm = getLocalNowHHmm();
    const entryId = `${med.medicineId}_prn_${Date.now()}`;
    logActionMutation.mutate({
      entryId,
      profileId: med.profileId,
      medicineId: med.medicineId,
      scheduledLocalDateTime: `${todayIso}T${nowHHmm}`,
      timezoneId,
      status: "TAKEN_ON_TIME",
      takenAtUtc: new Date().toISOString(),
      takenAtLocal: `${todayIso}T${nowHHmm}`,
      dosage: med.dosage,
      doseNotes: "PRN dose logged on web",
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Today&apos;s Schedule</h1>
          <p className="text-sm text-muted-foreground">
            {new Date(`${todayIso}T12:00:00`).toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}{" "}
            · {activeProfile.fullName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-card p-1">
            <Button
              size="sm"
              variant={!isTimelineView ? "default" : "ghost"}
              onClick={() => router.replace("/dashboard?view=cards")}
              className="h-8 rounded-lg px-3"
            >
              <List className="h-3.5 w-3.5" />
              Cards
            </Button>
            <Button
              size="sm"
              variant={isTimelineView ? "default" : "ghost"}
              onClick={() => router.replace("/dashboard?view=timeline")}
              className="h-8 rounded-lg px-3"
            >
              <Clock className="h-3.5 w-3.5" />
              Timeline
            </Button>
          </div>
          <Button asChild size="sm">
            <Link href="/medicines/new">
              <Plus className="h-4 w-4" />
              Add Medicine
            </Link>
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Today Progress</p>
              <p className="mt-1 text-2xl font-bold">
                {takenTodayCount} / {scheduledSlots.length}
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
              <p className="text-xs font-medium text-muted-foreground">Remaining Today</p>
              <p className="mt-1 text-2xl font-bold">{remainingTodayCount}</p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">30-Day Adherence</p>
              <p className="mt-1 text-2xl font-bold">
                {analyticsQuery.data ? `${analyticsQuery.data.adherenceRate}%` : "—"}
              </p>
            </div>
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-container text-primary">
              <Sparkles className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between pt-5">
            <div>
              <p className="text-xs font-medium text-muted-foreground">Low Stock Alerts</p>
              <p className="mt-1 text-2xl font-bold">{lowStockCount}</p>
            </div>
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                lowStockCount > 0
                  ? "bg-destructive-container text-destructive-container-foreground"
                  : "bg-success-container text-success-container-foreground"
              }`}
            >
              <AlertCircle className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Honest Device Boundary Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary-container/50 px-4 py-3 text-xs text-primary-container-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <p>
          Doses logged here are tagged <strong>Web Self-Reported</strong> and sync to Android
          without replaying alarms or carrier SMS. Full-screen alarms, snoozes, photo confirmation,
          and geofencing remain native to the Android app.
        </p>
      </div>

      {/* Scheduled Doses Grouped by Time Slot */}
      {sortedSlotKeys.length === 0 ? (
        <EmptyState
          icon={<Pill className="h-7 w-7" />}
          title="No scheduled doses for today"
          description="Add a medication with daily, weekly, cyclical, or interval schedules to populate your daily timeline."
          action={
            <Button asChild>
              <Link href="/medicines/new">
                <Plus className="h-4 w-4" />
                Add your first medicine
              </Link>
            </Button>
          }
        />
      ) : (
        <div className={isTimelineView ? "relative space-y-6 pl-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-primary/30" : "space-y-5"}>
          {sortedSlotKeys.map((slotKey) => {
            const slotItems = groupedByTime[slotKey] ?? [];
            const isCollapsed = Boolean(collapsedSlots[slotKey]);
            const formattedSlot = formatTimeDisplay(
              slotKey,
              activeProfile.timeFormat as "SYSTEM" | "HOUR_12" | "HOUR_24",
            );
            const completedInSlot = slotItems.filter(
              (s) => s.status === "TAKEN_ON_TIME" || s.status === "TAKEN_LATE" || s.status === "SKIPPED",
            ).length;

            return (
              <section key={slotKey} className="relative space-y-3">
                {isTimelineView ? (
                  <span
                    className="absolute -left-[22px] top-1.5 h-3 w-3 rounded-full border-2 border-primary bg-background"
                    aria-hidden="true"
                  />
                ) : null}

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-primary-container px-2.5 py-1 text-xs font-bold text-primary-container-foreground">
                      <Clock className="h-3.5 w-3.5" />
                      {formattedSlot}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {completedInSlot} of {slotItems.length} completed
                    </span>
                  </div>

                  {activeProfile.slotRollupEnabled || isTimelineView ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setCollapsedSlots((prev) => ({ ...prev, [slotKey]: !prev[slotKey] }))
                      }
                    >
                      {isCollapsed ? (
                        <>
                          Expand <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          Collapse <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>

                {!isCollapsed ? (
                  <div className="space-y-3">
                    {slotItems.map((item) => {
                      const [slotH, slotM] = slotKey.split(":").map(Number);
                      const slotMinutes = (slotH ?? 0) * 60 + (slotM ?? 0);
                      const elapsed = nowMinutes - slotMinutes;
                      const isTaken =
                        item.status === "TAKEN_ON_TIME" || item.status === "TAKEN_LATE";
                      const isSkipped = item.status === "SKIPPED";
                      const isMissed =
                        item.status === "MISSED" ||
                        (!isTaken && !isSkipped && elapsed >= missedAfterMins);
                      const isLate =
                        !isTaken && !isSkipped && !isMissed && elapsed >= lateAfterMins;

                      const verificationLabel =
                        VERIFICATION_SOURCE_LABELS[item.verificationSource as VerificationSource] ??
                        item.verificationSource;

                      return (
                        <Card key={item.entryId} className="transition-shadow hover:shadow-md">
                          <CardContent className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex items-start gap-3.5">
                              {item.hasPhoto ? (
                                <DosePhotoThumbnail key={item.entryId} entryId={item.entryId} name={item.medicationName} />
                              ) : <PillVisual
                                shape={item.pillShape}
                                color={item.pillColor}
                                size={52}
                              />}
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <h2 className="text-base font-bold text-foreground">
                                    {item.medicationName}
                                  </h2>
                                  {item.medicineNotes ? (
                                    <Badge variant="note" className="font-semibold">
                                      {item.medicineNotes}
                                    </Badge>
                                  ) : null}
                                </div>

                                <p className="text-sm text-muted-foreground">
                                  {formatDosageDisplay(item.dosage, item.dosageUnit)}
                                  {item.takenAtLocal ? (
                                    <span className="ml-2 text-xs">
                                      · Taken at{" "}
                                      {formatTimeDisplay(
                                        item.takenAtLocal.slice(11, 16),
                                        activeProfile.timeFormat as "SYSTEM" | "HOUR_12" | "HOUR_24",
                                      )}
                                    </span>
                                  ) : null}
                                </p>

                                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                  {item.currentStock !== null ? (
                                    <Badge variant={item.lowStock ? "destructive" : "success"}>
                                      {item.lowStock ? "Refill soon: " : "Stock: "}
                                      {formatStockQuantity(item.currentStock)} left
                                    </Badge>
                                  ) : null}

                                  {!item.isProjected ? (
                                    <Badge variant="outline" className="text-[11px]">
                                      <ShieldCheck className="h-3 w-3 text-primary" />
                                      {verificationLabel}
                                    </Badge>
                                  ) : null}

                                  {item.skipReason ? (
                                    <Badge variant="skipped">Reason: {item.skipReason}</Badge>
                                  ) : null}

                                  {item.doseNotes ? (
                                    <Badge variant="secondary">Note: {item.doseNotes}</Badge>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            {/* Action Controls */}
                            <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
                              {isTaken ? (
                                <>
                                  <Badge variant={item.status === "TAKEN_LATE" ? "warning" : "success"} className="h-9 px-3 text-xs">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {item.status === "TAKEN_LATE" ? "Taken Late" : "Taken"}
                                  </Badge>
                                  {activeProfile.allowDoseNotes ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setNoteTarget(item);
                                        setNoteDraft(item.doseNotes ?? "");
                                      }}
                                    >
                                      <FileText className="h-3.5 w-3.5" />
                                      Note
                                    </Button>
                                  ) : null}
                                  {activeProfile.allowDoseUndo ? (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setUndoTarget(item)}
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Undo
                                    </Button>
                                  ) : null}
                                </>
                              ) : isSkipped ? (
                                <>
                                  <Badge variant="skipped" className="h-9 px-3 text-xs">
                                    Skipped
                                  </Badge>
                                  {activeProfile.allowDoseUndo ? (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => setUndoTarget(item)}
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                      Undo
                                    </Button>
                                  ) : null}
                                </>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    variant={isMissed ? "destructive" : isLate ? "warning" : "default"}
                                    disabled={logActionMutation.isPending}
                                    onClick={() => handleTake(item, isLate || isMissed)}
                                    className="min-w-[104px]"
                                  >
                                    {isMissed ? "Missed · Take" : isLate ? "Mark Late" : "Take"}
                                  </Button>

                                  {activeProfile.allowCustomDoseTime ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setCustomTimeTarget(item);
                                        setCustomTimeValue(getLocalNowHHmm());
                                      }}
                                      title="Record custom intake time"
                                    >
                                      <Clock className="h-3.5 w-3.5" />
                                    </Button>
                                  ) : null}

                                  {activeProfile.allowDoseSkipping ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setSkipTarget(item);
                                        setSkipReason(CLINICAL_SKIP_REASONS[0]);
                                      }}
                                    >
                                      <SkipForward className="h-3.5 w-3.5" />
                                      Skip
                                    </Button>
                                  ) : null}
                                </>
                              )}
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {/* As Needed (PRN) Section */}
      {prnMeds.length > 0 ? (
        <section className="space-y-3 pt-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-foreground">As Needed (PRN)</h2>
            <span className="text-xs text-muted-foreground">Log only when taken</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {prnMeds.map((med) => (
              <Card key={med.medicineId}>
                <CardContent className="flex items-center justify-between gap-3 pt-5">
                  <div className="flex items-center gap-3">
                    <PillVisual
                      shape={med.pillShape as PillShape}
                      color={med.pillColor}
                      size={44}
                    />
                    <div>
                      <p className="font-bold text-foreground">{med.medicationName}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDosageDisplay(med.dosage, med.dosageUnit as DosageUnit)}
                        {med.frequency.asNeededIntervalHours
                          ? ` · min ${med.frequency.asNeededIntervalHours}h interval`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={logActionMutation.isPending}
                    onClick={() => handleLogPrn(med)}
                  >
                    Log Dose
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      {/* Clinical Skip Reason Dialog */}
      <Dialog open={Boolean(skipTarget)} onOpenChange={(o) => !o && setSkipTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Skip Dose — {skipTarget?.medicationName}</DialogTitle>
            <DialogDescription>
              Recording a clinical skip reason preserves your adherence streak accurately.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {CLINICAL_SKIP_REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                onClick={() => setSkipReason(reason)}
                className={`w-full rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition-colors cursor-pointer ${
                  skipReason === reason
                    ? "border-primary bg-primary-container text-primary-container-foreground"
                    : "border-border bg-card hover:bg-muted"
                }`}
              >
                {reason}
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSkipTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!skipTarget) return;
                logActionMutation.mutate({
                  entryId: skipTarget.entryId,
                  profileId: skipTarget.profileId,
                  medicineId: skipTarget.medicineId,
                  scheduledLocalDateTime: skipTarget.scheduledLocalDateTime,
                  timezoneId,
                  status: "SKIPPED",
                  skipReason,
                  dosage: skipTarget.dosage,
                });
                setSkipTarget(null);
              }}
            >
              Confirm Skip
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dose Note Dialog */}
      <Dialog open={Boolean(noteTarget)} onOpenChange={(o) => !o && setNoteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Dose Note — {noteTarget?.medicationName}</DialogTitle>
            <DialogDescription>
              Record meal context, side effects, or clinical observations for this dose.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {DOSE_NOTE_SUGGESTIONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() =>
                    setNoteDraft((prev) => (prev ? `${prev}; ${chip}` : chip))
                  }
                  className="rounded-lg border border-border bg-muted/60 px-2.5 py-1 text-xs font-medium hover:bg-primary-container hover:text-primary-container-foreground cursor-pointer"
                >
                  + {chip}
                </button>
              ))}
            </div>
            <Textarea
              value={noteDraft}
              onChange={(e) => setNoteDraft(e.target.value)}
              placeholder="e.g., Taken with breakfast, felt fine"
              maxLength={1000}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoteTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!noteTarget) return;
                logActionMutation.mutate({
                  entryId: noteTarget.entryId,
                  profileId: noteTarget.profileId,
                  medicineId: noteTarget.medicineId,
                  scheduledLocalDateTime: noteTarget.scheduledLocalDateTime,
                  timezoneId,
                  status: noteTarget.status,
                  takenAtUtc: noteTarget.takenAtUtc,
                  takenAtLocal: noteTarget.takenAtLocal,
                  dosage: noteTarget.dosage,
                  doseNotes: noteDraft.trim() || null,
                });
                setNoteTarget(null);
              }}
            >
              Save Note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Custom Intake Time Dialog */}
      <Dialog
        open={Boolean(customTimeTarget)}
        onOpenChange={(o) => !o && setCustomTimeTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Custom Dose Time</DialogTitle>
            <DialogDescription>
              Log the actual time you took {customTimeTarget?.medicationName}.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="custom-dose-time">Time taken</Label>
            <Input
              id="custom-dose-time"
              type="time"
              value={customTimeValue}
              onChange={(e) => setCustomTimeValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCustomTimeTarget(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!customTimeTarget) return;
                handleTake(customTimeTarget, false, customTimeValue);
                setCustomTimeTarget(null);
              }}
            >
              Log with Time
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Undo Safety Confirmation AlertDialog */}
      <AlertDialog open={Boolean(undoTarget)} onOpenChange={(o) => !o && setUndoTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revert dose status?</AlertDialogTitle>
            <AlertDialogDescription>
              This will mark <strong>{undoTarget?.medicationName}</strong> back to Pending and
              restore any automatically deducted inventory stock.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!undoTarget) return;
                logActionMutation.mutate({
                  entryId: undoTarget.entryId,
                  profileId: undoTarget.profileId,
                  medicineId: undoTarget.medicineId,
                  scheduledLocalDateTime: undoTarget.scheduledLocalDateTime,
                  timezoneId,
                  status: "PENDING",
                  takenAtUtc: null,
                  takenAtLocal: null,
                  skipReason: null,
                  dosage: undoTarget.dosage,
                  isUndo: true,
                });
                setUndoTarget(null);
              }}
            >
              Revert to Pending
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
