import { getAnalyticsDayDetails, validAnalyticsDate, getAnalyticsCalendarMonth, validAnalyticsMonth } from "@/server/services/analytics-day-details";
import { z } from "zod";
import { ANALYTICS_RANGES } from "@/lib/domain/analytics-ranges";
import { getAnalyticsDashboard } from "@/server/services/analytics-dashboard";
import {
  getAnalyticsShare,
  createAnalyticsShare,
  revokeAnalyticsShare,
  validTimeZone,
} from "@/server/services/analytics-share";
import {
  computePharmacyOrder,
  exportAccountData,
  getAnalyticsSummary,
} from "@/server/services/medication-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const analyticsRouter = createTRPCRouter({
  calendarMonth: protectedProcedure
    .input(z.object({
      profileId: z.string().min(1),
      month: z.string().refine(validAnalyticsMonth),
      timeZone: z.string().max(100).refine(validTimeZone),
    }))
    .query(({ ctx, input }) => getAnalyticsCalendarMonth(ctx.accountId, input)),
  dayDetails: protectedProcedure
    .input(z.object({
      profileId: z.string().min(1),
      date: z.string().refine(validAnalyticsDate),
      timeZone: z.string().max(100).refine(validTimeZone),
      cursor: z.number().int().min(0).max(100000).optional(),
    }))
    .query(({ ctx, input }) => getAnalyticsDayDetails(ctx.accountId, input)),
  dashboard: protectedProcedure
    .input(
      z.object({
        profileId: z.string().min(1),
        range: z.enum(ANALYTICS_RANGES),
        timeZone: z.string().max(100).refine(validTimeZone),
      }),
    )
    .query(({ ctx, input }) =>
      getAnalyticsDashboard(ctx.accountId, input.profileId, input.range, input.timeZone),
    ),

  shareStatus: protectedProcedure
    .input(z.object({ profileId: z.string().min(1) }))
    .query(({ ctx, input }) => getAnalyticsShare(ctx.accountId, input.profileId)),
  createShare: protectedProcedure
    .input(
      z.object({
        profileId: z.string().min(1),
        timeZone: z.string().max(100).refine(validTimeZone),
      }),
    )
    .mutation(({ ctx, input }) =>
      createAnalyticsShare(ctx.accountId, input.profileId, input.timeZone),
    ),
  revokeShare: protectedProcedure
    .input(z.object({ profileId: z.string().min(1) }))
    .mutation(({ ctx, input }) => revokeAnalyticsShare(ctx.accountId, input.profileId)),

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
