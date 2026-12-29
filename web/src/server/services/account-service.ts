import "server-only";
import crypto from "crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { generateOpaqueDeviceToken, logSyncMetadata } from "@/server/auth/mobile-auth";
import { getDb, schema, type AppDatabase } from "@/server/db";
import type { ConsentScopes } from "@/lib/domain/schemas";

export class DomainError extends Error {
  constructor(
    public readonly code:
      | "BAD_REQUEST"
      | "UNAUTHORIZED"
      | "FORBIDDEN"
      | "NOT_FOUND"
      | "CONFLICT"
      | "TOO_MANY_REQUESTS",
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export async function nextAccountSyncRevision(
  tx: Parameters<Parameters<AppDatabase["transaction"]>[0]>[0],
  accountId: string,
): Promise<number> {
  const [updated] = await tx
    .update(schema.accounts)
    .set({
      syncRevision: sql`${schema.accounts.syncRevision} + 1`,
      updatedAt: new Date(),
    })
    .where(eq(schema.accounts.id, accountId))
    .returning({ syncRevision: schema.accounts.syncRevision });

  if (!updated) {
    throw new DomainError("NOT_FOUND", "Account not found");
  }
  return updated.syncRevision;
}

export async function registerAccount(input: {
  email: string;
  password: string;
  displayName: string;
  deviceId?: string;
  deviceName?: string;
  platform?: "WEB" | "ANDROID";
  createInitialProfile?: boolean;
}) {
  const db = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  const existing = await db.query.accounts.findFirst({
    where: eq(schema.accounts.email, normalizedEmail),
  });
  if (existing) {
    throw new DomainError("CONFLICT", "An account with this email already exists.");
  }

  const passwordHash = await hashPassword(input.password);
  const now = new Date();

  const result = await db.transaction(async (tx) => {
    const [account] = await tx
      .insert(schema.accounts)
      .values({
        email: normalizedEmail,
        passwordHash,
        displayName: input.displayName.trim(),
        role: "PATIENT",
        syncRevision: input.createInitialProfile === false ? 0 : 1,
      })
      .returning();

    if (!account) {
      throw new DomainError("BAD_REQUEST", "Unable to create account.");
    }

    // Privacy-by-default: clinical notes, verification badges, and contact details stay OFF until opted in
    await tx.insert(schema.syncConsentScopes).values({
      accountId: account.id,
      syncMedicationAndSchedule: true,
      syncClinicalProfileNotes: false,
      syncVerificationBadges: false,
      syncContactDetails: false,
    });

    if (input.createInitialProfile !== false) {
      const profileId = `prof_${crypto.randomUUID()}`;
      await tx.insert(schema.patientProfiles).values({
        accountId: account.id,
        profileId,
        fullName: input.displayName.trim(),
        age: 30,
        gender: "DO_NOT_SPECIFY",
        isCurrentUser: true,
        syncRevision: 1,
        clientUpdatedAt: now,
        updatedByOrigin: "WEB_PORTAL",
      });
    }

    let deviceToken: string | null = null;
    let deviceId: string | null = null;

    if (input.platform === "ANDROID" || input.deviceName) {
      const generated = generateOpaqueDeviceToken();
      deviceToken = generated.rawToken;
      deviceId = input.deviceId?.trim() || `dev_${crypto.randomUUID()}`;
      await tx.insert(schema.syncDevices).values({
        accountId: account.id,
        deviceId,
        deviceName: input.deviceName?.trim() || "Android Device",
        platform: input.platform ?? "ANDROID",
        tokenHash: generated.tokenHash,
        lastCursor: 0,
        syncState: "IDLE",
      });
    }

    return {
      account: {
        id: account.id,
        email: account.email,
        displayName: account.displayName,
        role: account.role,
      },
      deviceId,
      deviceToken,
    };
  });

  logSyncMetadata("account_registered", {
    platform: input.platform ?? "WEB",
    hasDeviceToken: Boolean(result.deviceToken),
  });

  return result;
}

export async function loginMobileDevice(input: {
  email: string;
  password: string;
  deviceId?: string;
  deviceName?: string;
  platform?: "WEB" | "ANDROID";
}) {
  const db = getDb();
  const normalizedEmail = input.email.trim().toLowerCase();

  const account = await db.query.accounts.findFirst({
    where: eq(schema.accounts.email, normalizedEmail),
  });

  if (!account) {
    throw new DomainError("UNAUTHORIZED", "Invalid email or password.");
  }

  const valid = await verifyPassword(input.password, account.passwordHash);
  if (!valid) {
    throw new DomainError("UNAUTHORIZED", "Invalid email or password.");
  }

  const deviceId = input.deviceId?.trim() || `dev_${crypto.randomUUID()}`;
  const deviceName = input.deviceName?.trim() || "Android Device";
  const platform = input.platform ?? "ANDROID";
  const { rawToken, tokenHash } = generateOpaqueDeviceToken();

  await db
    .insert(schema.syncDevices)
    .values({
      accountId: account.id,
      deviceId,
      deviceName,
      platform,
      tokenHash,
      lastCursor: 0,
      syncState: "IDLE",
      revokedAt: null,
    })
    .onConflictDoUpdate({
      target: [schema.syncDevices.accountId, schema.syncDevices.deviceId],
      set: {
        deviceName,
        tokenHash,
        revokedAt: null,
        syncState: "IDLE",
      },
    });

  const profiles = await db
    .select({ id: schema.patientProfiles.profileId, name: schema.patientProfiles.fullName, age: schema.patientProfiles.age })
    .from(schema.patientProfiles)
    .where(and(eq(schema.patientProfiles.accountId, account.id), isNull(schema.patientProfiles.deletedAt)))
    .orderBy(schema.patientProfiles.fullName, schema.patientProfiles.profileId);

  logSyncMetadata("mobile_device_authenticated", { platform });

  return {
    account: {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
    },
    deviceId,
    deviceToken: rawToken,
    profiles,
    syncRevision: account.syncRevision,
  };
}

export async function issueDeviceTokenForAccount(
  accountId: string,
  input: { deviceName: string; platform: "ANDROID" | "WEB" },
) {
  const db = getDb();
  const deviceId = `dev_${crypto.randomUUID()}`;
  const { rawToken, tokenHash } = generateOpaqueDeviceToken();

  const [device] = await db
    .insert(schema.syncDevices)
    .values({
      accountId,
      deviceId,
      deviceName: input.deviceName.trim(),
      platform: input.platform,
      tokenHash,
      lastCursor: 0,
      syncState: "IDLE",
    })
    .returning();

  if (!device) {
    throw new DomainError("BAD_REQUEST", "Failed to create sync device.");
  }

  return {
    id: device.id,
    deviceId: device.deviceId,
    deviceName: device.deviceName,
    platform: device.platform,
    rawToken,
    createdAt: device.createdAt,
  };
}

export async function revokeDeviceToken(accountId: string, deviceRecordId: string) {
  const db = getDb();
  const [updated] = await db
    .update(schema.syncDevices)
    .set({ revokedAt: new Date(), syncState: "REVOKED" })
    .where(
      and(eq(schema.syncDevices.id, deviceRecordId), eq(schema.syncDevices.accountId, accountId)),
    )
    .returning({ id: schema.syncDevices.id });

  if (!updated) {
    throw new DomainError("NOT_FOUND", "Linked device not found.");
  }
  return updated;
}

export async function getConsentScopes(accountId: string): Promise<ConsentScopes> {
  const db = getDb();
  const existing = await db.query.syncConsentScopes.findFirst({
    where: eq(schema.syncConsentScopes.accountId, accountId),
  });
  if (!existing) {
    return {
      syncMedicationAndSchedule: true,
      syncClinicalProfileNotes: false,
      syncVerificationBadges: false,
      syncContactDetails: false,
    };
  }
  return {
    syncMedicationAndSchedule: existing.syncMedicationAndSchedule,
    syncClinicalProfileNotes: existing.syncClinicalProfileNotes,
    syncVerificationBadges: existing.syncVerificationBadges,
    syncContactDetails: existing.syncContactDetails,
  };
}

export async function updateConsentScopes(accountId: string, scopes: ConsentScopes) {
  const db = getDb();
  const [updated] = await db
    .insert(schema.syncConsentScopes)
    .values({
      accountId,
      ...scopes,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.syncConsentScopes.accountId,
      set: {
        ...scopes,
        updatedAt: new Date(),
      },
    })
    .returning();

  return updated;
}

export async function getSyncDashboardState(accountId: string) {
  const db = getDb();
  const [account, consent, devices, conflicts] = await Promise.all([
    db.query.accounts.findFirst({
      where: eq(schema.accounts.id, accountId),
      columns: { id: true, email: true, displayName: true, syncRevision: true, updatedAt: true },
    }),
    getConsentScopes(accountId),
    db
      .select({
        id: schema.syncDevices.id,
        deviceId: schema.syncDevices.deviceId,
        deviceName: schema.syncDevices.deviceName,
        platform: schema.syncDevices.platform,
        lastCursor: schema.syncDevices.lastCursor,
        lastSyncedAt: schema.syncDevices.lastSyncedAt,
        syncState: schema.syncDevices.syncState,
        revokedAt: schema.syncDevices.revokedAt,
        createdAt: schema.syncDevices.createdAt,
      })
      .from(schema.syncDevices)
      .where(eq(schema.syncDevices.accountId, accountId))
      .orderBy(desc(schema.syncDevices.createdAt)),
    db
      .select()
      .from(schema.syncConflicts)
      .where(eq(schema.syncConflicts.accountId, accountId))
      .orderBy(desc(schema.syncConflicts.createdAt))
      .limit(50),
  ]);

  if (!account) {
    throw new DomainError("NOT_FOUND", "Account not found.");
  }

  return {
    account,
    consent,
    devices,
    conflicts,
    activeDeviceCount: devices.filter((d) => d.revokedAt === null).length,
    unresolvedConflictCount: conflicts.filter((c) => c.resolvedAt === null).length,
  };
}

export async function acknowledgeSyncConflict(accountId: string, conflictId: string) {
  const db = getDb();
  const [updated] = await db
    .update(schema.syncConflicts)
    .set({ resolvedAt: new Date() })
    .where(
      and(
        eq(schema.syncConflicts.id, conflictId),
        eq(schema.syncConflicts.accountId, accountId),
        isNull(schema.syncConflicts.resolvedAt),
      ),
    )
    .returning();

  if (!updated) {
    throw new DomainError("NOT_FOUND", "Conflict entry not found.");
  }
  return updated;
}
