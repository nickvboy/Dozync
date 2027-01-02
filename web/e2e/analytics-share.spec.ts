import { test, expect } from "@playwright/test";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";

test("private owner creates a live, read-only, revocable analytics link", async ({ browser }) => {
  test.skip(process.env.DOZYNC_ANALYTICS_SMOKE !== "1", "Explicit local test smoke test only");
  test.setTimeout(100_000);
  const cfg = dotenv.parse(readFileSync(".env.test"));
  const dbUrl = new URL(cfg.DATABASE_URL!);
  const origin = process.env.PLAYWRIGHT_BASE_URL;
  if (
    cfg.DOZYNC_DB_ENV !== "test" ||
    dbUrl.pathname !== "/dozync_test" ||
    dbUrl.port !== "5439" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(dbUrl.hostname) ||
    origin !== "http://127.0.0.1:3093"
  )
    throw new Error("Local test smoke guard failed");
  const pool = new Pool({ connectionString: cfg.DATABASE_URL });
  const account = randomUUID(),
    profile = "prof_" + randomUUID(),
    medicine = "med_" + randomUUID();
  const entry = "entry_" + randomUUID(),
    email = "analytics-smoke-" + account + "@example.invalid";
  const password = randomUUID() + randomUUID();
  const owner = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    timezoneId: "UTC",
  });
  const visitor = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    timezoneId: "UTC",
  });
  try {
    const hash = await bcrypt.hash(password, 12);
    await pool.query(
      "INSERT INTO accounts (id,email,password_hash,display_name) VALUES ($1,$2,$3,$4)",
      [account, email, hash, "Synthetic Analytics"],
    );
    await pool.query(
      "INSERT INTO patient_profiles (account_id,profile_id,full_name,is_current_user) VALUES ($1,$2,$3,true)",
      [account, profile, "Synthetic Profile"],
    );
    await pool.query(
      "INSERT INTO medicines (account_id,profile_id,medicine_id,medication_name,dosage,dosage_unit,frequency) VALUES ($1,$2,$3,$4,1,'MG',$5::jsonb)",
      [
        account,
        profile,
        medicine,
        "Synthetic Medicine",
        JSON.stringify({
          pattern: "DAILY",
          isRollingInterval: false,
          asNeededNotifyEligible: true,
        }),
      ],
    );
    const day = new Date().toISOString().slice(0, 10);
    await pool.query(
      "INSERT INTO schedule_entries (account_id,profile_id,medicine_id,entry_id,scheduled_local_date_time,timezone_id,status) VALUES ($1,$2,$3,$4,$5,'UTC','TAKEN_ON_TIME')",
      [account, profile, medicine, entry, day + "T08:00"],
    );
    await pool.query(
      "INSERT INTO schedule_entries (account_id,profile_id,medicine_id,entry_id,scheduled_local_date_time,timezone_id,status,taken_at_utc) VALUES ($1,$2,$3,$4,$5,'UTC','TAKEN_LATE',$6)",
      [account, profile, medicine, "late_" + randomUUID(), day + "T13:00", day + "T16:30:00Z"],
    );    const page = await owner.newPage();
    await page.goto(origin + "/login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/dashboard");
    await page.setViewportSize({ width: 320, height: 740 });
    const mobileNav = page.getByRole("navigation", { name: "Mobile navigation" });
    await expect(mobileNav.getByRole("link", { name: "Analytics" })).toBeVisible();
    await mobileNav.getByRole("link", { name: "Analytics" }).click();
    await page.waitForURL("**/analytics");
    await expect(mobileNav.getByRole("link", { name: "Analytics" })).toHaveAttribute("aria-current", "page");
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Analytics" })).toBeVisible();
    await page.goto(origin + "/analytics");
    await expect(page.getByRole("heading", { name: "Medication Analytics" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Adherence by Time Period" })).toBeVisible();
    await expect(page.getByText(/3 hours or more after schedule/)).toBeVisible();
    const calendar = page.getByRole("group", { name: "Dose calendar" });
    await expect(calendar.getByRole("button", { name: /Late: 1/ })).toBeVisible();
    await calendar.getByRole("button", { name: "Previous month" }).click();
    await expect(calendar.getByRole("button", { name: "Today" })).toBeVisible();
    await calendar.getByRole("button", { name: "Today" }).click();
    const headings = await page.getByRole("heading", { level: 2 }).allTextContents();
    expect(headings.findIndex((h) => h.includes("Daily dose details"))).toBeGreaterThanOrEqual(0);
    expect(headings.findIndex((h) => h.includes("Per-Medication Adherence")))
      .toBeGreaterThan(headings.findIndex((h) => h.includes("Daily dose details")));
    const daily = page.getByRole("region", { name: "Daily dose details" });
    await expect(daily.getByRole("heading", { name: "Daily dose details" })).toBeVisible();
    await expect(daily.getByText("Taken late", { exact: true })).toBeVisible();
    await expect(daily.getByText("Scheduled 1:00 PM", { exact: true })).toBeVisible();
    await expect(daily.getByText(/Recorded taken 4:30 PM.*3h 30m/)).toBeVisible();
    const weekly = page.getByRole("heading", { name: "Weekly Adherence Trend" }).locator("..");
    await weekly.getByRole("button").first().click();
    await expect(daily.getByText("No scheduled doses found for this date.")).toBeVisible();
    await daily.getByRole("button", { name: "Today" }).click();
    await expect(daily.getByText("Taken late", { exact: true })).toBeVisible();
    await expect(page.getByText("Taken on Time", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Share analytics" }).click();
    await page.getByRole("button", { name: "Create share link" }).click();
    const linkField = page.getByLabel("Profile link");
    await expect(linkField).toBeVisible();
    const link = await linkField.inputValue();
    expect(link).toMatch(/^http:\/\/127\.0\.0\.1:3093\/s#[A-Za-z0-9_-]{22}$/);
    const shared = await visitor.newPage();
    const initial = await shared.goto(link);
    expect(initial?.headers()["referrer-policy"]).toBe("no-referrer");
    expect(initial?.headers()["cache-control"]).toContain("no-store");
    expect(initial?.headers()["x-robots-tag"]).toContain("noindex");
    await expect(shared.getByRole("heading", { name: "Medication Analytics" })).toBeVisible();
    await expect(shared.getByText("Synthetic Profile")).toBeVisible();
    const sharedDaily = shared.getByRole("region", { name: "Daily dose details" });
    const sharedCalendar = shared.getByRole("group", { name: "Dose calendar" });
    await expect(sharedDaily.getByRole("heading", { name: "Daily dose details" })).toBeVisible();
    await expect(sharedCalendar.getByRole("button", { name: /Late: 1/ })).toBeVisible();
    await expect(sharedDaily.getByText("Scheduled 1:00 PM", { exact: true })).toBeVisible();
    await sharedCalendar.getByRole("button", { name: "Previous month" }).click();
    await sharedCalendar.getByRole("button", { name: "Today" }).click();
    await expect(sharedDaily.getByText("Taken late", { exact: true })).toBeVisible();
    await expect(shared.getByRole("button", { name: "Share analytics" })).toHaveCount(0);
    expect(
      await shared.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await shared.setViewportSize({ width: 320, height: 740 });
    await expect(shared.getByText("Taken on Time", { exact: true })).toBeVisible();
    expect(
      await shared.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await shared
      .getByRole("group", { name: "Analytics time range" })
      .getByRole("button", { name: "7 Days" })
      .click();
    await expect(shared.getByText("7 Days adherence")).toBeVisible();
    await pool.query(
      "UPDATE schedule_entries SET status='MISSED' WHERE account_id=$1 AND entry_id=$2",
      [account, entry],
    );
    await expect(
      shared
        .getByText("Missed Doses", { exact: true })
        .locator("..")
        .getByText("1", { exact: true }),
    ).toBeVisible({ timeout: 25_000 });
    await page.getByRole("button", { name: "Revoke link" }).click();
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(shared.getByRole("heading", { name: "Share link unavailable" })).toBeVisible({
      timeout: 25_000,
    });
    await expect(shared.getByText("Synthetic Profile")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(page.getByRole("button", { name: "Share analytics" })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await owner.close();
    await visitor.close();
    // Only the uniquely generated synthetic account from this test is removed.
    await pool.query("DELETE FROM accounts WHERE id=$1 AND email=$2", [account, email]);
    await pool.end();
  }
});
