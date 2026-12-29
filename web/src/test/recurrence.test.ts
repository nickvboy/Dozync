import { describe, expect, it } from "vitest";
import { assertNotProductionDatabase } from "@/env";
import {
  buildDeterministicEntryId,
  calculateRefillQuantity,
  formatDosageDisplay,
  generateScheduleSlots,
  getStockDeductionAmount,
  shouldTakeOnDate,
  type MedicineLike,
} from "@/lib/domain/recurrence";

const baseMed: MedicineLike = {
  medicineId: "med_syn_test_1",
  profileId: "prof_syn_1",
  medicationName: "Syntholox",
  dosage: 500,
  dosageUnit: "MG",
  timesPerDay: 2,
  frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
  scheduledTimes: ["08:00", "20:00"],
  pillShape: "ROUND",
  pillColor: "#6339B5",
  currentStock: 30,
  refillThreshold: 10,
  autoDeductOnTake: true,
  startDate: "2026-12-01",
  endDate: null,
  isArchived: false,
  customDosages: null,
};

describe("Dozync Domain Recurrence & Stock Parity", () => {
  it("generates deterministic entryIds matching Android ScheduleRecurrenceEngine", () => {
    expect(buildDeterministicEntryId("med_abc", "2026-12-29", "8:00")).toBe(
      "med_abc_2026_12_29_08_00",
    );
  });

  it("projects DAILY and CYCLICAL schedules accurately", () => {
    const daily = generateScheduleSlots(baseMed, "2026-12-29", "2026-12-30");
    expect(daily).toHaveLength(4);
    expect(daily[0]?.scheduledLocalDateTime).toBe("2026-12-29T08:00");
    expect(daily[3]?.scheduledLocalDateTime).toBe("2026-12-30T20:00");

    const cyclical: MedicineLike = {
      ...baseMed,
      startDate: "2026-12-01",
      frequency: {
        pattern: "CYCLICAL",
        cycleActiveDays: 3,
        cycleRestDays: 2,
        isRollingInterval: false,
        asNeededNotifyEligible: true,
      },
    };
    expect(shouldTakeOnDate(cyclical, "2026-12-01")).toBe(true);
    expect(shouldTakeOnDate(cyclical, "2026-12-03")).toBe(true);
    expect(shouldTakeOnDate(cyclical, "2026-12-04")).toBe(false);
    expect(shouldTakeOnDate(cyclical, "2026-12-05")).toBe(false);
    expect(shouldTakeOnDate(cyclical, "2026-12-06")).toBe(true);
  });

  it("projects EVERY_X_HOURS across midnight boundaries", () => {
    const q8h: MedicineLike = {
      ...baseMed,
      timesPerDay: 3,
      scheduledTimes: ["22:00"],
      startDate: "2026-12-28",
      frequency: {
        pattern: "EVERY_X_HOURS",
        intervalHours: 8,
        isRollingInterval: false,
        asNeededNotifyEligible: true,
      },
    };
    const slots = generateScheduleSlots(q8h, "2026-12-29", "2026-12-29");
    expect(slots.map((s) => s.scheduledLocalDateTime)).toEqual([
      "2026-12-29T06:00",
      "2026-12-29T14:00",
      "2026-12-29T22:00",
    ]);
  });

  it("deducts stock and calculates refill quantities identically to Android", () => {
    // Chemical strength (500 mg) deducts 1 physical unit, not 500
    expect(getStockDeductionAmount(baseMed, "08:00")).toBe(1);
    expect(calculateRefillQuantity(baseMed, 30)).toBe(60);

    // Fractional half-tablet deducts 0.5
    const halfTab: MedicineLike = {
      ...baseMed,
      dosage: 0.5,
      dosageUnit: "TABLET",
      timesPerDay: 1,
      scheduledTimes: ["08:00"],
    };
    expect(getStockDeductionAmount(halfTab, "08:00")).toBe(0.5);
    expect(calculateRefillQuantity(halfTab, 30)).toBe(15);
    expect(formatDosageDisplay(0.5, "TABLET")).toBe("½ tablets");
  });

  it("enforces database production safety guards", () => {
    expect(() =>
      assertNotProductionDatabase(
        "postgresql://user:pass@localhost:5432/dozync_prod",
        "test",
      ),
    ).toThrow(/SAFETY GUARD/);

    expect(() =>
      assertNotProductionDatabase(
        "postgresql://user:pass@localhost:5432/dozync_dev",
        "test",
      ),
    ).toThrow(/SAFETY GUARD/);

    expect(() =>
      assertNotProductionDatabase(
        "postgresql://user:pass@localhost:5439/dozync_test",
        "test",
      ),
    ).not.toThrow();
  });
});
