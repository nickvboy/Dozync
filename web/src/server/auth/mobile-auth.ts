import "server-only";
import crypto from "crypto";
import { and, eq, isNull } from "drizzle-orm";
import { getDb, schema } from "@/server/db";

export function generateOpaqueDeviceToken(): { rawToken: string; tokenHash: string } {
  const rawToken = `dzc_v1_${crypto.randomBytes(32).toString("base64url")}`;
  return { rawToken, tokenHash: hashDeviceToken(rawToken) };
}

export function hashDeviceToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export interface MobileAuthContext {
  accountId: string;
  deviceId: string;
  deviceRecordId: string;
  platform: string;
}

/**
 * Verifies an Authorization: Bearer <token> header against hashed tokens in sync_devices.
 * Strictly checks that the device token has not been revoked.
 */
export async function authenticateMobileRequest(
  request: Request,
): Promise<MobileAuthContext | null> {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const rawToken = authHeader.slice("Bearer ".length).trim();
  if (rawToken.length < 16) return null;

  const tokenHash = hashDeviceToken(rawToken);
  const db = getDb();
  const device = await db.query.syncDevices.findFirst({
    where: and(eq(schema.syncDevices.tokenHash, tokenHash), isNull(schema.syncDevices.revokedAt)),
  });

  if (!device) return null;

  return {
    accountId: device.accountId,
    deviceId: device.deviceId,
    deviceRecordId: device.id,
    platform: device.platform,
  };
}

/**
 * Privacy-safe audit logger: logs only non-sensitive metadata (accountId hash, counts, status).
 * NEVER logs medication names, dosages, dose notes, allergies, contacts, tokens, or passwords.
 */
export function logSyncMetadata(event: string, meta: Record<string, string | number | boolean>) {
  if (process.env.NODE_ENV === "test") return;
  console.info(JSON.stringify({ service: "dozync-sync", event, ...meta, ts: new Date().toISOString() }));
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

/** Simple sliding-window in-memory rate limiter for auth & sync endpoints. */
export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}
