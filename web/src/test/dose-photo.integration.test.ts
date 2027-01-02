import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
vi.mock("server-only", () => ({}));
import { closeDbPool, getDb, schema } from "@/server/db";
import { sanitizeDoseJpeg, saveDosePhoto, readOwnerDosePhoto, deleteOwnerDosePhoto } from "@/server/services/dose-photo";
import { getAnalyticsDayDetails } from "@/server/services/analytics-day-details";
import { getScheduleForRange } from "@/server/services/medication-service";
import { createAnalyticsShare, readAnalyticsShareWidget } from "@/server/services/analytics-share";

const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAEAAQDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==", "base64");
afterAll(async () => { await closeDbPool(); });

describe("private dose thumbnails", () => {
  it("limits dimensions and strips metadata before storing", () => {
    const exif = Buffer.from([0xff, 0xe1, 0, 8, 69, 120, 105, 102, 0, 0]);
    const withExif = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
    const cleaned = sanitizeDoseJpeg(withExif);
    expect(cleaned).not.toBeNull();
    expect(cleaned!.includes(Buffer.from("Exif"))).toBe(false);
    expect(sanitizeDoseJpeg(Buffer.from("<svg/>"))).toBeNull();
    expect(sanitizeDoseJpeg(Buffer.concat([jpeg, Buffer.alloc(140000)]))).toBeNull();
    const oversized = Buffer.from(jpeg);
    const sof = oversized.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof).toBeGreaterThan(0);
    oversized.writeUInt16BE(1000, sof + 5);
    expect(sanitizeDoseJpeg(oversized)).toBeNull();
  });

  it("scopes photos to the owner, excludes public links, and respects permanent removal", async () => {
    const db = getDb(), a = randomUUID(), b = randomUUID();
    const profile = "prof_" + randomUUID(), med = "med_" + randomUUID(), entry = "entry_" + randomUUID();
    const date = "2027-01-01";
    try {
      await db.insert(schema.accounts).values([a, b].map(id => ({
        id, email: id + "@example.invalid", displayName: "Synthetic", passwordHash: "not-a-login",
      })));
      await db.insert(schema.patientProfiles).values({ accountId: a, profileId: profile, fullName: "Synthetic" });
      await db.insert(schema.medicines).values({
        accountId: a, profileId: profile, medicineId: med, medicationName: "Example",
        dosage: 1, dosageUnit: "MG", frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
      });
      await db.insert(schema.scheduleEntries).values({
        accountId: a, profileId: profile, medicineId: med, entryId: entry,
        scheduledLocalDateTime: date + "T08:00", timezoneId: "UTC", status: "TAKEN_ON_TIME",
      });
      const clean = sanitizeDoseJpeg(jpeg)!;
      expect(await saveDosePhoto(b, entry, clean)).toBe(false);
      expect(await saveDosePhoto(a, entry, clean)).toBe(true);
      expect(await readOwnerDosePhoto(b, entry)).toBeNull();
      expect(await readOwnerDosePhoto(a, entry)).toEqual(clean);
      const details = await getAnalyticsDayDetails(a, { profileId: profile, date, timeZone: "UTC" });
      expect(details.entries[0]?.hasPhoto).toBe(true);
      const schedule = await getScheduleForRange(a, { profileId: profile, startDate: date, endDate: date });
      expect(schedule.find(x => x.entryId === entry)?.status).toBe("TAKEN_ON_TIME");
      const link = await createAnalyticsShare(a, profile, "UTC");
      const shared = await readAnalyticsShareWidget(link.path.split("#")[1]!, { kind: "day", date });
      expect(JSON.stringify(shared)).not.toContain("hasPhoto");
      expect(JSON.stringify(shared)).not.toContain(clean.toString("base64"));
      await deleteOwnerDosePhoto(b, entry);
      expect(await readOwnerDosePhoto(a, entry)).not.toBeNull();
      await deleteOwnerDosePhoto(a, entry);
      expect(await readOwnerDosePhoto(a, entry)).toBeNull();
      expect(await saveDosePhoto(a, entry, clean)).toBe(true);
      expect(await readOwnerDosePhoto(a, entry)).toBeNull();
    } finally {
      await db.delete(schema.accounts).where(eq(schema.accounts.id, a));
      await db.delete(schema.accounts).where(eq(schema.accounts.id, b));
    }
  });
});
