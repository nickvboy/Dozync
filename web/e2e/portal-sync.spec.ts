import { expect, test } from "@playwright/test";

test.describe("Dozync Web Portal & Live Sync E2E (Synthetic Fixtures)", () => {
  test("registers synthetic user, logs medication & dose, verifies Android offline sync appears on web", async ({
    page,
    request,
  }) => {
    const uniqueEmail = `e2e.synthetic.${Date.now()}@dozync.local`;
    const password = "DozyncE2ePassword2026!";

    // 1. Register via UI
    await page.goto("/register");
    await page.getByLabel("Display Name").fill("Taylor Synthetic");
    await page.getByLabel("Email").fill(uniqueEmail);
    await page.getByLabel("Password (10+ characters)").fill(password);
    await page.getByLabel("Confirm Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();

    await page.waitForURL("**/profiles", { timeout: 15_000 });
    await expect(page.getByText("Create a patient profile to manage medicines", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Create patient profile" }).click();
    await page.getByLabel("Full Name").fill("Taylor Synthetic");
    await page.getByLabel("Age", { exact: true }).fill("41");
    await page.getByRole("button", { name: "Create Profile", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Taylor Synthetic" })).toBeVisible();

    // 2. Add a synthetic medication via Web Portal form
    await page.goto("/medicines/new");
    await page.getByLabel("Medication Name").fill("Syntholox E2E");
    await page.getByLabel("Dosage Amount").fill("250");
    await page.getByRole("button", { name: "Add Medication" }).click();

    await page.waitForURL("**/medicines", { timeout: 15_000 });
    await expect(page.getByText("Syntholox E2E")).toBeVisible();

    // 3. Navigate to Today dashboard and mark dose Taken
    await page.goto("/dashboard");
    await expect(page.getByText("Syntholox E2E")).toBeVisible();
    await page.getByRole("button", { name: /Take|Mark Late|Missed/ }).first().click();
    await expect(page.getByText("Web Self-Reported")).toBeVisible({ timeout: 10_000 });

    // 4. Simulate Android offline client logging in via /api/v1/auth/login and pushing a medication via /api/v1/sync
    const loginRes = await request.post("/api/v1/auth/login", {
      data: {
        email: uniqueEmail,
        password,
        deviceId: "android_e2e_device_1",
        deviceName: "Synthetic E2E Android",
        platform: "ANDROID",
      },
    });
    expect(loginRes.ok()).toBe(true);
    const loginJson = (await loginRes.json()) as { deviceToken: string; deviceId: string };

    // First pull to discover the web profileId
    const pullRes = await request.post("/api/v1/sync", {
      headers: { Authorization: `Bearer ${loginJson.deviceToken}` },
      data: {
        deviceId: loginJson.deviceId,
        sinceCursor: 0,
        isFirstSync: true,
        timezoneId: "UTC",
        mutations: [],
      },
    });
    expect(pullRes.ok()).toBe(true);
    const pullJson = (await pullRes.json()) as {
      nextCursor: number;
      deltas: {
        profiles: Array<{ profileId: string }>;
        medicines: Array<{ medicationName: string }>;
      };
    };

    // Verify phone received the web-created medication!
    expect(pullJson.deltas.medicines.some((m) => m.medicationName === "Syntholox E2E")).toBe(true);
    const profileId = pullJson.deltas.profiles[0]!.profileId;

    // Push an offline-created medication from Android
    const pushRes = await request.post("/api/v1/sync", {
      headers: { Authorization: `Bearer ${loginJson.deviceToken}` },
      data: {
        deviceId: loginJson.deviceId,
        sinceCursor: pullJson.nextCursor,
        isFirstSync: false,
        timezoneId: "UTC",
        mutations: [
          {
            idempotencyKey: `e2e_android_med_${Date.now()}`,
            entityType: "MEDICINE",
            entityId: "med_android_e2e_placebinol",
            operation: "UPSERT",
            clientUpdatedAt: new Date().toISOString(),
            payload: {
              medicineId: "med_android_e2e_placebinol",
              profileId,
              medicationName: "Placebinol FromAndroid",
              dosage: 1,
              dosageUnit: "CAPSULE",
              timesPerDay: 1,
              frequency: { pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true },
              scheduledTimes: ["12:00"],
              currentStock: 12,
              refillThreshold: 4,
              autoDeductOnTake: true,
              pillShape: "CAPSULE",
              pillColor: "#10B981",
              isArchived: false,
              sortOrder: 1,
            },
          },
        ],
      },
    });
    expect(pushRes.ok()).toBe(true);

    // 5. Verify Android's offline medication is now visible on Web Portal!
    await page.goto("/medicines");
    await expect(page.getByText("Placebinol FromAndroid")).toBeVisible({ timeout: 10_000 });

    // 6. Verify Schedule, Analytics, Pharmacy, Sync & Settings pages render cleanly
    await page.goto("/schedule");
    await expect(page.getByRole("heading", { name: "Schedule & Dose History" })).toBeVisible();

    await page.goto("/analytics");
    await expect(page.getByRole("heading", { name: "Adherence Analytics" })).toBeVisible();

    await page.goto("/pharmacy");
    await expect(page.getByRole("heading", { name: "Pharmacy Refill Order" })).toBeVisible();

    await page.goto("/sync");
    await expect(page.getByText("Synthetic E2E Android")).toBeVisible();

    await page.goto("/settings");
    await expect(page.getByText("Android Device-Only Capabilities")).toBeVisible();
  });
});
