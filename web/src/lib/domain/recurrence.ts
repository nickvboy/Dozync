import {
  DOSAGE_UNIT_LABELS,
  type DosageUnit,
  type MedicationStatus,
  type PillShape,
} from "./constants";
import type { FrequencyConfig } from "./schemas";

export interface MedicineLike {
  medicineId: string;
  profileId: string;
  medicationName: string;
  dosage: number;
  dosageUnit: DosageUnit;
  timesPerDay: number;
  frequency: FrequencyConfig;
  scheduledTimes: string[];
  pillShape: PillShape;
  pillColor: string;
  currentStock: number | null;
  refillThreshold: number | null;
  autoDeductOnTake: boolean;
  startDate: string | null;
  endDate: string | null;
  isArchived: boolean;
  customDosages: Record<string, number> | null;
}

export interface ProjectedScheduleSlot {
  entryId: string;
  profileId: string;
  medicineId: string;
  scheduledLocalDateTime: string; // YYYY-MM-DDTHH:mm
  dosage: number;
  status: MedicationStatus;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatIsoDate(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseIsoDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y ?? 2026, month: m ?? 1, day: d ?? 1 };
}

export function addDaysToIsoDate(dateStr: string, days: number): string {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDaysIso(startDate: string, endDate: string): number {
  const a = parseIsoDateParts(startDate);
  const b = parseIsoDateParts(endDate);
  const utcA = Date.UTC(a.year, a.month - 1, a.day);
  const utcB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((utcB - utcA) / 86_400_000);
}

/** ISO day of week: 1 = Monday ... 7 = Sunday (matches Java DayOfWeek.value) */
export function isoDayOfWeek(dateStr: string): number {
  const { year, month, day } = parseIsoDateParts(dateStr);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return jsDay === 0 ? 7 : jsDay;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function floorMod(a: number, b: number): number {
  return ((a % b) + b) % b;
}

/** Deterministic entryId matching Android ScheduleRecurrenceEngine.kt */
export function buildDeterministicEntryId(
  medicineId: string,
  isoDate: string,
  timeHHmm: string,
): string {
  const normalizedTime = normalizeTimeHHmm(timeHHmm);
  return `${medicineId}_${isoDate}_${normalizedTime}`.replaceAll(":", "_").replaceAll("-", "_");
}

export function normalizeTimeHHmm(time: string): string {
  const [hStr, mStr] = time.split(":");
  const h = Math.max(0, Math.min(23, Number(hStr ?? 0)));
  const m = Math.max(0, Math.min(59, Number(mStr ?? 0)));
  return `${pad2(h)}:${pad2(m)}`;
}

/** Mirrors Android Medicine.getDosageForTime */
export function getDosageForTime(medicine: MedicineLike, timeHHmm?: string | null): number {
  if (!timeHHmm || !medicine.customDosages) return medicine.dosage;
  const padded = normalizeTimeHHmm(timeHHmm);
  if (medicine.customDosages[padded] !== undefined) {
    return medicine.customDosages[padded]!;
  }
  const [h, m] = padded.split(":");
  const unpadded = `${Number(h)}:${m}`;
  if (medicine.customDosages[unpadded] !== undefined) {
    return medicine.customDosages[unpadded]!;
  }
  return medicine.dosage;
}

/** Mirrors Android Medicine.getStockDeductionAmount */
export function getStockDeductionAmount(
  medicine: MedicineLike,
  timeHHmm?: string | null,
  dosageOverride?: number | null,
): number {
  const targetDosage = dosageOverride ?? getDosageForTime(medicine, timeHHmm);
  switch (medicine.dosageUnit) {
    case "MG":
    case "MCG":
    case "MEQ":
      return 1.0;
    case "TABLET":
    case "CAPSULE":
    case "AMPULE":
    case "SACHET":
    case "SCOOP":
      return targetDosage >= 0.1 && targetDosage <= 10.0 ? targetDosage : 1.0;
    case "DROP":
    case "ML":
    case "PUFF":
    case "SPRAY":
      return Math.max(0.1, targetDosage);
  }
}

/** Mirrors Android Medicine.calculateRefillQuantity(supplyDays) */
export function calculateRefillQuantity(medicine: MedicineLike, supplyDays: number): number {
  const days = Math.max(1, Math.floor(supplyDays));
  const isDrop =
    medicine.dosageUnit === "DROP" ||
    (medicine.dosageUnit !== "SPRAY" && medicine.pillShape === "DROPS");
  const freq = medicine.frequency;
  const effectiveTimesPerDay = Math.max(1, medicine.timesPerDay);

  let totalIntakes: number;
  switch (freq.pattern) {
    case "DAILY":
      totalIntakes = effectiveTimesPerDay * days;
      break;
    case "WEEKLY": {
      const daysPerWk =
        freq.selectedDaysOfWeek && freq.selectedDaysOfWeek.length > 0
          ? freq.selectedDaysOfWeek.length
          : (freq.daysPerWeek ?? 1);
      totalIntakes = Math.ceil((daysPerWk / 7) * days) * effectiveTimesPerDay;
      break;
    }
    case "MONTHLY": {
      const daysPerMo =
        freq.selectedDaysOfMonth && freq.selectedDaysOfMonth.length > 0
          ? freq.selectedDaysOfMonth.length
          : (freq.daysPerMonth ?? 1);
      totalIntakes = Math.ceil((daysPerMo / 30) * days) * effectiveTimesPerDay;
      break;
    }
    case "EVERY_X_DAYS": {
      const interval = Math.max(1, freq.intervalDays ?? 2);
      totalIntakes = Math.ceil(days / interval) * effectiveTimesPerDay;
      break;
    }
    case "EVERY_X_HOURS": {
      const interval = Math.max(1, Math.min(24, freq.intervalHours ?? 4));
      totalIntakes = Math.ceil((days * 24) / interval);
      break;
    }
    case "AS_NEEDED":
      totalIntakes = Math.max(1, Math.ceil(days / 3));
      break;
    case "CYCLICAL": {
      const active = Math.max(1, freq.cycleActiveDays ?? 21);
      const rest = Math.max(0, freq.cycleRestDays ?? 7);
      const cycleLength = active + rest;
      const totalDoseDays =
        cycleLength > 0
          ? Math.floor(days / cycleLength) * active + Math.min(days % cycleLength, active)
          : days;
      totalIntakes = totalDoseDays * effectiveTimesPerDay;
      break;
    }
    case "CUSTOM": {
      const interval = Math.max(1, freq.intervalWeeks ?? 1);
      const selectedDays = freq.selectedDaysOfWeek;
      if (selectedDays && selectedDays.length > 0) {
        totalIntakes = Math.ceil((selectedDays.length / (7 * interval)) * days) * effectiveTimesPerDay;
      } else if (freq.intervalWeeks && freq.intervalWeeks > 1) {
        totalIntakes = Math.ceil((1 / (7 * interval)) * days) * effectiveTimesPerDay;
      } else {
        totalIntakes = effectiveTimesPerDay * days;
      }
      break;
    }
  }

  let dosesPerIntake: number;
  switch (medicine.dosageUnit) {
    case "MG":
    case "MCG":
    case "MEQ":
    case "DROP":
      dosesPerIntake = 1.0;
      break;
    case "TABLET":
    case "CAPSULE":
    case "AMPULE":
    case "SACHET":
    case "SCOOP": {
      if (
        medicine.customDosages &&
        Object.keys(medicine.customDosages).length > 0 &&
        medicine.scheduledTimes.length > 0
      ) {
        const sum = medicine.scheduledTimes.reduce((acc, t) => {
          const d = getDosageForTime(medicine, t);
          return acc + (d >= 0.1 && d <= 10.0 ? d : 1.0);
        }, 0);
        dosesPerIntake = sum / medicine.scheduledTimes.length;
      } else {
        dosesPerIntake = medicine.dosage >= 0.1 && medicine.dosage <= 10.0 ? medicine.dosage : 1.0;
      }
      break;
    }
    case "ML":
    case "PUFF":
    case "SPRAY": {
      if (
        medicine.customDosages &&
        Object.keys(medicine.customDosages).length > 0 &&
        medicine.scheduledTimes.length > 0
      ) {
        const sum = medicine.scheduledTimes.reduce((acc, t) => acc + getDosageForTime(medicine, t), 0);
        dosesPerIntake = sum / medicine.scheduledTimes.length;
      } else {
        dosesPerIntake = medicine.dosage > 0 ? medicine.dosage : 1.0;
      }
      break;
    }
  }

  if (isDrop) {
    const dropsPerIntake =
      medicine.customDosages &&
      Object.keys(medicine.customDosages).length > 0 &&
      medicine.scheduledTimes.length > 0
        ? medicine.scheduledTimes.reduce((acc, t) => acc + getDosageForTime(medicine, t), 0) /
          medicine.scheduledTimes.length
        : medicine.dosage > 0
          ? medicine.dosage
          : 1.0;
    return Math.max(1, Math.ceil((totalIntakes * dropsPerIntake) / 100));
  }

  return Math.max(1, Math.ceil(totalIntakes * dosesPerIntake));
}

/** Mirrors Android ScheduleRecurrenceEngine.shouldTakeOnDate */
export function shouldTakeOnDate(medicine: MedicineLike, dateStr: string): boolean {
  if (medicine.startDate && dateStr < medicine.startDate) return false;
  if (medicine.endDate && dateStr > medicine.endDate) return false;

  const freq = medicine.frequency;
  switch (freq.pattern) {
    case "DAILY":
    case "EVERY_X_HOURS":
      return true;
    case "AS_NEEDED":
      return false;
    case "CYCLICAL": {
      const activeDays = Math.max(1, freq.cycleActiveDays ?? 21);
      const restDays = Math.max(0, freq.cycleRestDays ?? 7);
      const cycleLength = activeDays + restDays;
      const baseDate = medicine.startDate ?? "2020-01-01";
      const diff = diffDaysIso(baseDate, dateStr);
      return floorMod(diff, cycleLength) < activeDays;
    }
    case "EVERY_X_DAYS": {
      const interval = Math.max(1, freq.intervalDays ?? 2);
      const baseDate = medicine.startDate ?? "2020-01-01";
      const diff = diffDaysIso(baseDate, dateStr);
      return floorMod(diff, interval) === 0;
    }
    case "WEEKLY": {
      const selected = freq.selectedDaysOfWeek;
      const dow = isoDayOfWeek(dateStr);
      if (selected && selected.length > 0) {
        return selected.includes(dow);
      }
      return dow <= (freq.daysPerWeek ?? 7);
    }
    case "MONTHLY": {
      const { year, month, day } = parseIsoDateParts(dateStr);
      const selected = freq.selectedDaysOfMonth;
      if (selected && selected.length > 0) {
        const maxDay = daysInMonth(year, month);
        return selected.some((target) => Math.min(target, maxDay) === day);
      }
      return day <= (freq.daysPerMonth ?? 30);
    }
    case "CUSTOM": {
      const intervalWks = Math.max(1, freq.intervalWeeks ?? 1);
      const baseDate = medicine.startDate ?? "2020-01-06"; // Monday
      const baseMonday = addDaysToIsoDate(baseDate, -(isoDayOfWeek(baseDate) - 1));
      const dateMonday = addDaysToIsoDate(dateStr, -(isoDayOfWeek(dateStr) - 1));
      const weeksDiff = Math.round(diffDaysIso(baseMonday, dateMonday) / 7);
      const isIntervalWeek = floorMod(weeksDiff, intervalWks) === 0;
      const selected = freq.selectedDaysOfWeek;
      const isDayMatch =
        selected && selected.length > 0
          ? selected.includes(isoDayOfWeek(dateStr))
          : freq.intervalWeeks && freq.intervalWeeks > 1
            ? isoDayOfWeek(dateStr) === isoDayOfWeek(baseDate)
            : true;
      return isIntervalWeek && isDayMatch;
    }
  }
}

function getDefaultTimesForCount(timesPerDay: number): string[] {
  if (timesPerDay <= 0) return [];
  if (timesPerDay === 1) return ["08:00"];
  if (timesPerDay === 2) return ["08:00", "20:00"];
  if (timesPerDay === 3) return ["08:00", "14:00", "20:00"];
  if (timesPerDay === 4) return ["08:00", "12:00", "16:00", "20:00"];
  const count = Math.max(1, Math.min(12, timesPerDay));
  const stepMinutes = Math.floor((14 * 60) / Math.max(1, count - 1));
  return Array.from({ length: count }, (_, i) => {
    const totalMins = 8 * 60 + i * stepMinutes;
    return `${pad2(Math.floor(totalMins / 60))}:${pad2(totalMins % 60)}`;
  });
}

/**
 * Generates projected schedule slots across [startDate, endDate] inclusive.
 * Mirrors Android ScheduleRecurrenceEngine.generateScheduleEntries.
 */
export function generateScheduleSlots(
  medicine: MedicineLike,
  startDate: string,
  endDate: string,
): ProjectedScheduleSlot[] {
  if (medicine.isArchived || medicine.frequency.pattern === "AS_NEEDED") {
    return [];
  }

  const effectiveStart =
    medicine.startDate && medicine.startDate > startDate ? medicine.startDate : startDate;
  const effectiveEnd =
    medicine.endDate && medicine.endDate < endDate ? medicine.endDate : endDate;
  if (effectiveStart > effectiveEnd) return [];

  const slots: ProjectedScheduleSlot[] = [];

  if (medicine.frequency.pattern === "EVERY_X_HOURS") {
    const intervalHours = Math.max(1, Math.min(24, medicine.frequency.intervalHours ?? 4));
    const startTime = normalizeTimeHHmm(medicine.scheduledTimes[0] ?? "08:00");
    const [startH, startM] = startTime.split(":").map(Number);
    const baseDate = medicine.startDate ?? "2020-01-01";
    const baseParts = parseIsoDateParts(baseDate);
    const startParts = parseIsoDateParts(effectiveStart);
    const endParts = parseIsoDateParts(effectiveEnd);

    const rangeStartMs = Date.UTC(startParts.year, startParts.month - 1, startParts.day, 0, 0);
    const rangeEndMs = Date.UTC(endParts.year, endParts.month - 1, endParts.day, 23, 59);
    const intervalMs = intervalHours * 3_600_000;
    let cursorMs = Date.UTC(
      baseParts.year,
      baseParts.month - 1,
      baseParts.day,
      startH ?? 8,
      startM ?? 0,
    );

    if (cursorMs < rangeStartMs) {
      const steps = Math.floor((rangeStartMs - cursorMs) / intervalMs);
      cursorMs += steps * intervalMs;
      while (cursorMs < rangeStartMs) cursorMs += intervalMs;
    } else if (!medicine.startDate && cursorMs > rangeStartMs) {
      const steps = Math.ceil((cursorMs - rangeStartMs) / intervalMs);
      cursorMs -= steps * intervalMs;
      while (cursorMs < rangeStartMs) cursorMs += intervalMs;
    }

    while (cursorMs <= rangeEndMs) {
      const dt = new Date(cursorMs);
      const itemDate = formatIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
      const timeStr = `${pad2(dt.getUTCHours())}:${pad2(dt.getUTCMinutes())}`;
      slots.push({
        entryId: buildDeterministicEntryId(medicine.medicineId, itemDate, timeStr),
        profileId: medicine.profileId,
        medicineId: medicine.medicineId,
        scheduledLocalDateTime: `${itemDate}T${timeStr}`,
        dosage: getDosageForTime(medicine, timeStr),
        status: "PENDING",
      });
      cursorMs += intervalMs;
    }
    return slots;
  }

  let cursorDate = effectiveStart;
  const effectiveTimes =
    medicine.scheduledTimes.length > 0
      ? medicine.scheduledTimes.map(normalizeTimeHHmm)
      : getDefaultTimesForCount(medicine.timesPerDay);

  while (cursorDate <= effectiveEnd) {
    if (shouldTakeOnDate(medicine, cursorDate)) {
      for (const timeStr of effectiveTimes) {
        slots.push({
          entryId: buildDeterministicEntryId(medicine.medicineId, cursorDate, timeStr),
          profileId: medicine.profileId,
          medicineId: medicine.medicineId,
          scheduledLocalDateTime: `${cursorDate}T${timeStr}`,
          dosage: getDosageForTime(medicine, timeStr),
          status: "PENDING",
        });
      }
    }
    cursorDate = addDaysToIsoDate(cursorDate, 1);
  }

  return slots;
}

export function normalizeLateOrMissedMinutes(value: number): number {
  return value >= 1 && value <= 14 ? value * 60 : value;
}

export function formatDosageDisplay(dosage: number, unit: DosageUnit): string {
  const labels = DOSAGE_UNIT_LABELS[unit];
  const isPlural = dosage !== 1;
  const formatted = Number.isInteger(dosage)
    ? String(dosage)
    : dosage === 0.5
      ? "½"
      : dosage === 1.5
        ? "1½"
        : dosage === 2.5
          ? "2½"
          : String(Number(dosage.toFixed(2)));
  return `${formatted} ${isPlural ? labels.plural : labels.singular}`;
}

export function formatStockQuantity(stock: number): string {
  return Number.isInteger(stock) ? String(stock) : String(Number(stock.toFixed(2)));
}

export function formatTimeDisplay(timeHHmm: string, timeFormat: "SYSTEM" | "HOUR_12" | "HOUR_24" = "HOUR_12"): string {
  const [hStr, mStr] = normalizeTimeHHmm(timeHHmm).split(":");
  const h = Number(hStr ?? 0);
  const m = Number(mStr ?? 0);
  if (timeFormat === "HOUR_24") {
    return `${pad2(h)}:${pad2(m)}`;
  }
  const period = h < 12 ? "AM" : "PM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${pad2(m)} ${period}`;
}

export function formatFrequencyDisplay(frequency: FrequencyConfig, timesPerDay: number): string {
  const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  let base: string;
  switch (frequency.pattern) {
    case "DAILY":
      base = timesPerDay > 1 ? `${timesPerDay}x Daily` : "Daily";
      break;
    case "AS_NEEDED":
      base =
        frequency.asNeededIntervalHours && frequency.asNeededIntervalHours > 0
          ? `As Needed (min ${frequency.asNeededIntervalHours} hrs)`
          : "As Needed (PRN)";
      break;
    case "CYCLICAL":
      base = `Cycle (${frequency.cycleActiveDays ?? 21} on, ${frequency.cycleRestDays ?? 7} off)`;
      break;
    case "EVERY_X_HOURS":
      base = `Every ${frequency.intervalHours ?? 4} Hours`;
      break;
    case "EVERY_X_DAYS":
      base = `Every ${frequency.intervalDays ?? 2} Days`;
      break;
    case "WEEKLY": {
      const days = frequency.selectedDaysOfWeek;
      if (days && days.length > 0) {
        const names = [...days]
          .sort((a, b) => a - b)
          .map((d) => dayNames[d - 1])
          .filter(Boolean)
          .join(", ");
        base = `Weekly (${names})`;
      } else {
        base = `${frequency.daysPerWeek ?? 7}x per week`;
      }
      break;
    }
    case "MONTHLY":
      base = `${frequency.daysPerMonth ?? 30}x per month`;
      break;
    case "CUSTOM": {
      const wk = frequency.intervalWeeks ?? 1;
      const days = frequency.selectedDaysOfWeek;
      if (wk > 1 && days && days.length > 0) {
        const names = [...days]
          .sort((a, b) => a - b)
          .map((d) => dayNames[d - 1])
          .filter(Boolean)
          .join(", ");
        base = `Every ${wk} weeks (${names})`;
      } else if (wk > 1) {
        base = `Every ${wk} weeks`;
      } else {
        base = "Custom";
      }
      break;
    }
  }
  return frequency.isRollingInterval ? `${base} (Rolling)` : base;
}

export function isLowStock(medicine: MedicineLike, timeHHmm?: string | null): boolean {
  if (medicine.currentStock === null) return false;
  const doseAmount = getStockDeductionAmount(medicine, timeHHmm);
  return (
    (medicine.refillThreshold !== null && medicine.currentStock <= medicine.refillThreshold) ||
    medicine.currentStock < doseAmount ||
    medicine.currentStock <= 0
  );
}
