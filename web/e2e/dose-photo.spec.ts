import { test, expect } from "@playwright/test";
import { Pool } from "pg";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

test("private dose thumbnails appear in cards but not public links", async ({ browser, request }) => {
  test.skip(process.env.DOZYNC_ANALYTICS_SMOKE !== "1", "Explicit local test only");
  test.setTimeout(90_000);
  const cfg = dotenv.parse(readFileSync(".env.test"));
  const dbUrl = new URL(cfg.DATABASE_URL!);
  const origin = process.env.PLAYWRIGHT_BASE_URL;
  if (cfg.DOZYNC_DB_ENV !== "test" || dbUrl.hostname !== "127.0.0.1" ||
      dbUrl.port !== "5439" || dbUrl.pathname !== "/dozync_test" ||
      origin !== "http://127.0.0.1:3093") throw new Error("Local test guard failed");
  const pool = new Pool({ connectionString: cfg.DATABASE_URL });
  const account = randomUUID(), profile = "prof_" + randomUUID(), med = "med_" + randomUUID();
  const entry = "entry_" + randomUUID(), email = account + "@example.invalid";
  const password = randomUUID(), token = "dzc_v1_" + randomBytes(32).toString("base64url");
  const owner = await browser.newContext({ timezoneId: "UTC", viewport: { width: 320, height: 740 } });
  const visitor = await browser.newContext({ timezoneId: "UTC" });
  try {
    await pool.query("INSERT INTO accounts (id,email,password_hash,display_name) VALUES ($1,$2,$3,$4)",
      [account, email, await bcrypt.hash(password, 12), "Synthetic"]);
    await pool.query("INSERT INTO patient_profiles (account_id,profile_id,full_name,is_current_user) VALUES ($1,$2,$3,true)",
      [account, profile, "Synthetic Profile"]);
    await pool.query("INSERT INTO medicines (account_id,profile_id,medicine_id,medication_name,dosage,dosage_unit,frequency) VALUES ($1,$2,$3,$4,1,'MG',$5::jsonb)",
      [account, profile, med, "Synthetic Medicine", JSON.stringify({ pattern: "DAILY", isRollingInterval: false, asNeededNotifyEligible: true })]);
    const day = new Date().toISOString().slice(0, 10);
    await pool.query("INSERT INTO schedule_entries (account_id,profile_id,medicine_id,entry_id,scheduled_local_date_time,timezone_id,status) VALUES ($1,$2,$3,$4,$5,'UTC','TAKEN_ON_TIME')",
      [account, profile, med, entry, day + "T08:00"]);
    await pool.query("INSERT INTO sync_devices (account_id,device_id,device_name,token_hash) VALUES ($1,$2,$3,$4)",
      [account, "test_" + randomUUID(), "Synthetic", createHash("sha256").update(token).digest("hex")]);
    const page = await owner.newPage();
    await page.goto(origin + "/login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL("**/dashboard");
    const encoded = await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 32; canvas.height = 32;
      const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#7c3aed"; ctx.fillRect(0, 0, 32, 32);
      return canvas.toDataURL("image/jpeg").split(",")[1]!;
    });
    const jpeg = Buffer.from(encoded, "base64");
    const upload = origin + "/api/v1/doses/" + entry + "/photo";
    const photo = origin + "/api/doses/" + entry + "/photo";
    expect((await request.put(upload, { data: jpeg, headers: { Authorization: "Bearer " + token, "Content-Type": "image/jpeg" } })).status()).toBe(200);
    expect((await visitor.request.get(photo)).status()).toBe(401);
    await page.reload();
    const thumb = page.getByRole("button", { name: "View confirmation photo for Synthetic Medicine" }).first();
    await expect(thumb).toHaveCount(0);
    await page.goto(origin + "/analytics");
    const row = page.getByRole("region", { name: "Daily dose details" }).getByRole("listitem").filter({ hasText: "Synthetic Medicine" }).first();
    const status = row.getByText("Taken on time", { exact: true });
    const photoButton = row.getByRole("button", { name: "View confirmation photo for Synthetic Medicine" });
    await expect(photoButton).toBeVisible();
    const badgeBox = await status.boundingBox(), photoBox = await photoButton.boundingBox();
    expect(photoBox!.y).toBeGreaterThan(badgeBox!.y + badgeBox!.height);
    await photoButton.click();
    await expect(page.getByRole("dialog", { name: "Confirmation photo" })).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Share analytics" }).click();
    await page.getByRole("button", { name: "Create share link" }).click();
    const link = await page.getByLabel("Profile link").inputValue();
    const shared = await visitor.newPage();
    await shared.goto(link);
    await expect(shared.getByRole("heading", { name: "Daily dose details" })).toBeVisible();
    await expect(shared.getByRole("button", { name: /View confirmation photo/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "View confirmation photo for Synthetic Medicine" }).first().click();
    await page.getByRole("button", { name: "Remove web photo" }).click();
    await expect(page.getByRole("button", { name: /View confirmation photo/ })).toHaveCount(0);
    expect((await request.put(upload, { data: jpeg, headers: { Authorization: "Bearer " + token, "Content-Type": "image/jpeg" } })).status()).toBe(200);
    expect((await owner.request.get(photo)).status()).toBe(404);
  } finally {
    await owner.close(); await visitor.close();
    await pool.query("DELETE FROM accounts WHERE id=$1 AND email=$2", [account, email]);
    await pool.end();
  }
});
