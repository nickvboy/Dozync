import { z } from "zod";
import { consentScopesSchema } from "@/lib/domain/schemas";
import {
  acknowledgeSyncConflict,
  getSyncDashboardState,
  issueDeviceTokenForAccount,
  revokeDeviceToken,
  updateConsentScopes,
} from "@/server/services/account-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const syncRouter = createTRPCRouter({
  status: protectedProcedure.query(({ ctx }) => getSyncDashboardState(ctx.accountId)),

  updateConsent: protectedProcedure
    .input(consentScopesSchema)
    .mutation(({ ctx, input }) => updateConsentScopes(ctx.accountId, input)),

  issueDeviceToken: protectedProcedure
    .input(
      z.object({
        deviceName: z.string().trim().min(1).max(120),
        platform: z.enum(["ANDROID", "WEB"]).default("ANDROID"),
      }),
    )
    .mutation(({ ctx, input }) => issueDeviceTokenForAccount(ctx.accountId, input)),

  revokeDevice: protectedProcedure
    .input(z.object({ deviceRecordId: z.string().uuid() }))
    .mutation(({ ctx, input }) => revokeDeviceToken(ctx.accountId, input.deviceRecordId)),

  acknowledgeConflict: protectedProcedure
    .input(z.object({ conflictId: z.string().uuid() }))
    .mutation(({ ctx, input }) => acknowledgeSyncConflict(ctx.accountId, input.conflictId)),
});
