import { z } from "zod";
import { profileCreateSchema, profileUpdateSchema } from "@/lib/domain/schemas";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  updateProfile,
} from "@/server/services/medication-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const profileRouter = createTRPCRouter({
  list: protectedProcedure.query(({ ctx }) => listProfiles(ctx.accountId)),

  create: protectedProcedure
    .input(profileCreateSchema)
    .mutation(({ ctx, input }) => createProfile(ctx.accountId, input)),

  update: protectedProcedure
    .input(profileUpdateSchema)
    .mutation(({ ctx, input }) => updateProfile(ctx.accountId, input)),

  setCurrent: protectedProcedure
    .input(z.object({ profileId: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      updateProfile(ctx.accountId, { profileId: input.profileId, isCurrentUser: true }),
    ),

  delete: protectedProcedure
    .input(z.object({ profileId: z.string().min(1) }))
    .mutation(({ ctx, input }) => deleteProfile(ctx.accountId, input.profileId)),
});
