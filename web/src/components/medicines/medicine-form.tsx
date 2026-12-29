"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  DOSAGE_UNITS,
  DOSAGE_UNIT_LABELS,
  FREQUENCY_PATTERNS,
  FREQUENCY_PATTERN_LABELS,
  PILL_SHAPES,
  PILL_SHAPE_LABELS,
  PRESET_PILL_COLORS,
  REMINDER_TYPES,
  type DosageUnit,
  type FrequencyPattern,
  type PillShape,
} from "@/lib/domain/constants";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PillVisual } from "@/components/ui/pill-visual";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/trpc/react";

const formSchema = z.object({
  medicationName: z.string().trim().min(1, "Medication name is required").max(160),
  dosage: z.coerce.number().positive("Enter a dosage greater than 0"),
  dosageUnit: z.enum(DOSAGE_UNITS),
  pattern: z.enum(FREQUENCY_PATTERNS),
  scheduledTimes: z.array(z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/)).max(24),
  selectedDaysOfWeek: z.array(z.number().int().min(1).max(7)),
  intervalHours: z.coerce.number().int().min(1).max(24).optional(),
  intervalDays: z.coerce.number().int().min(1).max(365).optional(),
  intervalWeeks: z.coerce.number().int().min(1).max(52).optional(),
  cycleActiveDays: z.coerce.number().int().min(1).max(365).optional(),
  cycleRestDays: z.coerce.number().int().min(0).max(365).optional(),
  asNeededIntervalHours: z.coerce.number().int().min(1).max(168).optional(),
  isRollingInterval: z.boolean(),
  pillShape: z.enum(PILL_SHAPES),
  pillColor: z.string(),
  currentStock: z.string().optional(),
  refillThreshold: z.string().optional(),
  autoDeductOnTake: z.boolean(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
  reminderType: z.enum(["INHERIT", ...REMINDER_TYPES]),
});

type MedicineFormValues = z.infer<typeof formSchema>;

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
];

interface MedicineFormProps {
  mode: "create" | "edit";
  medicineId?: string;
}

export function MedicineForm({ mode, medicineId }: MedicineFormProps) {
  const router = useRouter();
  const utils = api.useUtils();
  const profilesQuery = api.profile.list.useQuery();
  const activeProfile =
    profilesQuery.data?.find((p) => p.isCurrentUser) ?? profilesQuery.data?.[0] ?? null;

  const existingMedQuery = api.medication.getById.useQuery(
    { medicineId: medicineId ?? "" },
    { enabled: mode === "edit" && Boolean(medicineId) },
  );

  const form = useForm<MedicineFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      medicationName: "",
      dosage: 1,
      dosageUnit: "TABLET",
      pattern: "DAILY",
      scheduledTimes: ["08:00"],
      selectedDaysOfWeek: [1, 3, 5],
      intervalHours: 6,
      intervalDays: 2,
      intervalWeeks: 2,
      cycleActiveDays: 21,
      cycleRestDays: 7,
      asNeededIntervalHours: 6,
      isRollingInterval: false,
      pillShape: "ROUND",
      pillColor: "#6339B5",
      currentStock: "30",
      refillThreshold: "7",
      autoDeductOnTake: true,
      startDate: "",
      endDate: "",
      notes: "",
      reminderType: "INHERIT",
    },
  });

  React.useEffect(() => {
    const med = existingMedQuery.data;
    if (!med) return;
    form.reset({
      medicationName: med.medicationName,
      dosage: med.dosage,
      dosageUnit: med.dosageUnit as DosageUnit,
      pattern: med.frequency.pattern,
      scheduledTimes: med.scheduledTimes.length > 0 ? med.scheduledTimes : ["08:00"],
      selectedDaysOfWeek: med.frequency.selectedDaysOfWeek ?? [1, 3, 5],
      intervalHours: med.frequency.intervalHours ?? 6,
      intervalDays: med.frequency.intervalDays ?? 2,
      intervalWeeks: med.frequency.intervalWeeks ?? 2,
      cycleActiveDays: med.frequency.cycleActiveDays ?? 21,
      cycleRestDays: med.frequency.cycleRestDays ?? 7,
      asNeededIntervalHours: med.frequency.asNeededIntervalHours ?? 6,
      isRollingInterval: med.frequency.isRollingInterval ?? false,
      pillShape: med.pillShape as PillShape,
      pillColor: med.pillColor,
      currentStock: med.currentStock !== null ? String(med.currentStock) : "",
      refillThreshold: med.refillThreshold !== null ? String(med.refillThreshold) : "",
      autoDeductOnTake: med.autoDeductOnTake,
      startDate: med.startDate ?? "",
      endDate: med.endDate ?? "",
      notes: med.notes ?? "",
      reminderType: (med.reminderType as "ALARM" | "NOTIFICATION" | null) ?? "INHERIT",
    });
  }, [existingMedQuery.data, form]);

  const createMutation = api.medication.create.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.medication.invalidate(), utils.schedule.invalidate()]);
      toast.success("Medication added");
      router.push("/medicines");
    },
    onError: (err) => toast.error(err.message || "Failed to add medication"),
  });

  const updateMutation = api.medication.update.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.medication.invalidate(), utils.schedule.invalidate()]);
      toast.success("Medication updated");
      router.push("/medicines");
    },
    onError: (err) => toast.error(err.message || "Failed to update medication"),
  });

  const watchedShape = form.watch("pillShape");
  const watchedColor = form.watch("pillColor");
  const watchedPattern = form.watch("pattern");
  const watchedTimes = form.watch("scheduledTimes");
  const watchedDays = form.watch("selectedDaysOfWeek");

  const onSubmit = (values: MedicineFormValues) => {
    if (!activeProfile) {
      toast.error("Select or create a profile first.");
      return;
    }

    const times = values.pattern === "AS_NEEDED" ? [] : values.scheduledTimes;
    const stockNum =
      values.currentStock && values.currentStock.trim() !== ""
        ? Number(values.currentStock)
        : null;
    const thresholdNum =
      values.refillThreshold && values.refillThreshold.trim() !== ""
        ? Number(values.refillThreshold)
        : null;

    const payload = {
      profileId: existingMedQuery.data?.profileId ?? activeProfile.profileId,
      medicationName: values.medicationName,
      dosage: values.dosage,
      dosageUnit: values.dosageUnit,
      timesPerDay: values.pattern === "AS_NEEDED" ? 0 : Math.max(1, times.length),
      frequency: {
        pattern: values.pattern,
        selectedDaysOfWeek:
          values.pattern === "WEEKLY" || values.pattern === "CUSTOM"
            ? values.selectedDaysOfWeek
            : null,
        daysPerWeek: values.pattern === "WEEKLY" ? values.selectedDaysOfWeek.length : null,
        intervalHours: values.pattern === "EVERY_X_HOURS" ? values.intervalHours : null,
        intervalDays: values.pattern === "EVERY_X_DAYS" ? values.intervalDays : null,
        intervalWeeks: values.pattern === "CUSTOM" ? values.intervalWeeks : null,
        cycleActiveDays: values.pattern === "CYCLICAL" ? values.cycleActiveDays : null,
        cycleRestDays: values.pattern === "CYCLICAL" ? values.cycleRestDays : null,
        asNeededIntervalHours:
          values.pattern === "AS_NEEDED" ? values.asNeededIntervalHours : null,
        asNeededNotifyEligible: true,
        isRollingInterval: values.isRollingInterval,
      },
      scheduledTimes: times,
      pillShape: values.pillShape,
      pillColor: values.pillColor,
      currentStock: stockNum !== null && !Number.isNaN(stockNum) ? stockNum : null,
      refillThreshold:
        thresholdNum !== null && !Number.isNaN(thresholdNum) ? thresholdNum : null,
      autoDeductOnTake: values.autoDeductOnTake,
      startDate: values.startDate?.trim() || null,
      endDate: values.endDate?.trim() || null,
      notes: values.notes?.trim() || null,
      reminderType: values.reminderType === "INHERIT" ? null : values.reminderType,
      isArchived: existingMedQuery.data?.isArchived ?? false,
      sortOrder: existingMedQuery.data?.sortOrder ?? 0,
    };

    if (mode === "edit" && medicineId) {
      updateMutation.mutate({ medicineId, ...payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const isBusy = createMutation.isPending || updateMutation.isPending;

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
      {/* 1. Identification & Visual */}
      <Card>
        <CardHeader>
          <CardTitle>Identification & Appearance</CardTitle>
          <CardDescription>
            Choose a pill shape and color so this medication is instantly recognizable across web
            and Android.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <PillVisual shape={watchedShape} color={watchedColor} size={64} />
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="medicationName">Medication Name</Label>
              <Input
                id="medicationName"
                placeholder="e.g., Syntholox XR"
                {...form.register("medicationName")}
              />
              {form.formState.errors.medicationName ? (
                <p className="text-xs font-medium text-destructive">
                  {form.formState.errors.medicationName.message}
                </p>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Pill Shape</Label>
              <Controller
                control={form.control}
                name="pillShape"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PILL_SHAPES.map((shape) => (
                        <SelectItem key={shape} value={shape}>
                          {PILL_SHAPE_LABELS[shape]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Pill Color</Label>
              <div className="flex flex-wrap gap-2 pt-1">
                {PRESET_PILL_COLORS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    aria-label={preset.label}
                    onClick={() => form.setValue("pillColor", preset.hex)}
                    className={`h-7 w-7 rounded-full border-2 transition-transform cursor-pointer ${
                      watchedColor === preset.hex
                        ? "scale-110 border-foreground ring-2 ring-primary ring-offset-2 ring-offset-card"
                        : "border-transparent"
                    }`}
                    style={{ backgroundColor: preset.hex }}
                  />
                ))}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. Dosage & Frequency */}
      <Card>
        <CardHeader>
          <CardTitle>Dosage & Schedule</CardTitle>
          <CardDescription>
            Supports daily, weekly, monthly, interval, cyclical, rolling, and PRN schedules.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="dosage">Dosage Amount</Label>
              <Input
                id="dosage"
                type="number"
                step="any"
                min="0.1"
                {...form.register("dosage")}
              />
              {form.formState.errors.dosage ? (
                <p className="text-xs font-medium text-destructive">
                  {form.formState.errors.dosage.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label>Dosage Unit</Label>
              <Controller
                control={form.control}
                name="dosageUnit"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DOSAGE_UNITS.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {DOSAGE_UNIT_LABELS[unit].singular} ({unit})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="space-y-1.5">
              <Label>Frequency Pattern</Label>
              <Controller
                control={form.control}
                name="pattern"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(v) => field.onChange(v as FrequencyPattern)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FREQUENCY_PATTERNS.map((p) => (
                        <SelectItem key={p} value={p}>
                          {FREQUENCY_PATTERN_LABELS[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          {/* Conditional frequency parameters */}
          {(watchedPattern === "WEEKLY" || watchedPattern === "CUSTOM") && (
            <div className="space-y-2">
              <Label>Days of Week</Label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => {
                  const selected = watchedDays.includes(day.value);
                  return (
                    <button
                      key={day.value}
                      type="button"
                      onClick={() => {
                        const next = selected
                          ? watchedDays.filter((d) => d !== day.value)
                          : [...watchedDays, day.value].sort((a, b) => a - b);
                        form.setValue("selectedDaysOfWeek", next.length > 0 ? next : [day.value]);
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-foreground hover:bg-muted"
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
              {watchedPattern === "CUSTOM" ? (
                <div className="max-w-xs pt-2 space-y-1.5">
                  <Label htmlFor="intervalWeeks">Every X Weeks</Label>
                  <Input
                    id="intervalWeeks"
                    type="number"
                    min={1}
                    max={52}
                    {...form.register("intervalWeeks")}
                  />
                </div>
              ) : null}
            </div>
          )}

          {watchedPattern === "EVERY_X_HOURS" && (
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="intervalHours">Every X Hours (1–24)</Label>
              <Input
                id="intervalHours"
                type="number"
                min={1}
                max={24}
                {...form.register("intervalHours")}
              />
            </div>
          )}

          {watchedPattern === "EVERY_X_DAYS" && (
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="intervalDays">Every X Days</Label>
              <Input
                id="intervalDays"
                type="number"
                min={1}
                max={365}
                {...form.register("intervalDays")}
              />
            </div>
          )}

          {watchedPattern === "CYCLICAL" && (
            <div className="grid max-w-md gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cycleActiveDays">Active Days</Label>
                <Input
                  id="cycleActiveDays"
                  type="number"
                  min={1}
                  max={365}
                  {...form.register("cycleActiveDays")}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cycleRestDays">Pause / Rest Days</Label>
                <Input
                  id="cycleRestDays"
                  type="number"
                  min={0}
                  max={365}
                  {...form.register("cycleRestDays")}
                />
              </div>
            </div>
          )}

          {watchedPattern === "AS_NEEDED" ? (
            <div className="max-w-xs space-y-1.5">
              <Label htmlFor="asNeededIntervalHours">Minimum Safe Interval (hours)</Label>
              <Input
                id="asNeededIntervalHours"
                type="number"
                min={1}
                max={168}
                {...form.register("asNeededIntervalHours")}
              />
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label>Scheduled Intake Times</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => form.setValue("scheduledTimes", [...watchedTimes, "20:00"])}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Time
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {watchedTimes.map((time, idx) => (
                  <div
                    key={`${idx}-${time}`}
                    className="flex items-center gap-1.5 rounded-xl border border-border bg-muted/40 p-1.5"
                  >
                    <Input
                      type="time"
                      value={time}
                      onChange={(e) => {
                        const copy = [...watchedTimes];
                        copy[idx] = e.target.value;
                        form.setValue("scheduledTimes", copy);
                      }}
                      className="h-8 w-32 border-0 bg-card"
                    />
                    {watchedTimes.length > 1 ? (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          form.setValue(
                            "scheduledTimes",
                            watchedTimes.filter((_, i) => i !== idx),
                          )
                        }
                        aria-label="Remove scheduled time"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )}

          {(watchedPattern === "DAILY" ||
            watchedPattern === "EVERY_X_HOURS" ||
            watchedPattern === "EVERY_X_DAYS") && (
            <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
              <div>
                <p className="text-sm font-semibold">Rolling Intake Interval</p>
                <p className="text-xs text-muted-foreground">
                  Shift the next dose relative to when the previous dose was actually taken.
                </p>
              </div>
              <Controller
                control={form.control}
                name="isRollingInterval"
                render={({ field }) => (
                  <Switch checked={field.value} onCheckedChange={field.onChange} />
                )}
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Inventory, Course Duration & Notes */}
      <Card>
        <CardHeader>
          <CardTitle>Inventory, Course & Notes</CardTitle>
          <CardDescription>
            Track remaining stock with automatic deduction and low-stock refill warnings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="currentStock">Current Stock (optional)</Label>
              <Input
                id="currentStock"
                type="number"
                step="any"
                min="0"
                placeholder="e.g., 30"
                {...form.register("currentStock")}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refillThreshold">Low-Stock Warning Threshold</Label>
              <Input
                id="refillThreshold"
                type="number"
                step="any"
                min="0"
                placeholder="e.g., 7"
                {...form.register("refillThreshold")}
              />
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
            <div>
              <p className="text-sm font-semibold">Auto-Deduct Stock on Intake</p>
              <p className="text-xs text-muted-foreground">
                Automatically reduce stock when marked Taken (and restore if undone).
              </p>
            </div>
            <Controller
              control={form.control}
              name="autoDeductOnTake"
              render={({ field }) => (
                <Switch checked={field.value} onCheckedChange={field.onChange} />
              )}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="startDate">Start Date (optional)</Label>
              <Input id="startDate" type="date" {...form.register("startDate")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="endDate">End Date (optional)</Label>
              <Input id="endDate" type="date" {...form.register("endDate")} />
            </div>
            <div className="space-y-1.5">
              <Label>Android Reminder Style</Label>
              <Controller
                control={form.control}
                name="reminderType"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="INHERIT">Inherit profile default</SelectItem>
                      <SelectItem value="ALARM">Full-screen Alarm (Android)</SelectItem>
                      <SelectItem value="NOTIFICATION">Notification Chime (Android)</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notes">Clinical Instructions / Notes</Label>
            <Textarea
              id="notes"
              placeholder="e.g., Take with food or a full glass of water"
              {...form.register("notes")}
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={isBusy}>
          {isBusy ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving...
            </>
          ) : mode === "edit" ? (
            "Save Changes"
          ) : (
            "Add Medication"
          )}
        </Button>
      </div>
    </form>
  );
}
