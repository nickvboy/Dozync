import { describe, expect, it } from "vitest";
import { analyticsStartDate, dateInTimeZone } from "@/lib/domain/analytics-ranges";

describe("analytics periods", () => {
  it("uses inclusive day windows and real calendar months", () => {
    expect(analyticsStartDate("2027-01-01", "7d")).toBe("2026-12-26");
    expect(analyticsStartDate("2027-01-01", "30d")).toBe("2026-12-03");
    expect(analyticsStartDate("2027-08-31", "6m")).toBe("2027-02-28");
    expect(analyticsStartDate("2028-02-29", "12m")).toBe("2027-02-28");
    expect(analyticsStartDate("2027-01-01", "all")).toBe("0001-01-01");
    expect(analyticsStartDate("2027-01-01", "total")).toBe("0001-01-01");
  });
  it("uses the owner's time zone for the reporting date", () => {
    expect(dateInTimeZone(new Date("2027-01-02T02:00:00Z"), "America/New_York")).toBe("2027-01-01");
    expect(dateInTimeZone(new Date("2027-01-02T02:00:00Z"), "UTC")).toBe("2027-01-02");
  });
});
