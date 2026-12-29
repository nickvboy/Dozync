import { z } from "zod";
import {
  computePharmacyOrder,
  exportAccountData,
  getAnalyticsSummary,
} from "@/server/services/medication-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const analyticsRouter = createTRPCRouter({
  summary: protectedProcedure
    .input(
      z.object({
        profileId: z.string().min(1),
        range: z.enum(["7d", "30d", "90d", "all"]).default("30d"),
        todayIso: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      }),
    )
    .query(({ ctx, input }) => getAnalyticsSummary(ctx.accountId, input)),

  pharmacyOrder: protectedProcedure
    .input(
      z.object({
        profileId: z.string().optional(),
        supplyDays: z.number().int().min(1).max(365).default(30),
        lowStockOnly: z.boolean().default(false),
      }),
    )
    .query(({ ctx, input }) => computePharmacyOrder(ctx.accountId, input)),

  exportData: protectedProcedure
    .input(z.object({ profileId: z.string().optional() }).optional())
    .query(({ ctx, input }) => exportAccountData(ctx.accountId, input?.profileId)),
});
