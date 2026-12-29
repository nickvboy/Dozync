import { z } from "zod";
import { MEDICATION_STATUSES } from "@/lib/domain/constants";
import { scheduleEntryActionSchema } from "@/lib/domain/schemas";
import {
  getScheduleForRange,
  listDoseHistory,
  logWebDoseAction,
} from "@/server/services/medication-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const scheduleRouter = createTRPCRouter({
  getRange: protectedProcedure
    .input(
      z.object({
        profileId: z.string().min(1),
        startDate: z.string().regex(isoDateRegex),
        endDate: z.string().regex(isoDateRegex),
      }),
    )
    .query(({ ctx, input }) => getScheduleForRange(ctx.accountId, input)),

  listHistory: protectedProcedure
    .input(
      z.object({
        profileId: z.string().optional(),
        status: z.enum(MEDICATION_STATUSES).optional(),
        search: z.string().optional(),
        limit: z.number().int().min(1).max(200).default(100),
        offset: z.number().int().min(0).default(0),
      }),
    )
    .query(({ ctx, input }) => listDoseHistory(ctx.accountId, input)),

  logAction: protectedProcedure
    .input(scheduleEntryActionSchema)
    .mutation(({ ctx, input }) => logWebDoseAction(ctx.accountId, input)),
});
