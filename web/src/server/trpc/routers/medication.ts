import { z } from "zod";
import { medicineCreateSchema, medicineUpdateSchema } from "@/lib/domain/schemas";
import {
  bulkSetArchiveMedicines,
  createMedicine,
  deleteMedicine,
  getMedicineById,
  listMedicines,
  refillMedicineStock,
  updateMedicine,
} from "@/server/services/medication-service";
import { createTRPCRouter, protectedProcedure } from "../trpc";

export const medicationRouter = createTRPCRouter({
  list: protectedProcedure
    .input(
      z
        .object({
          profileId: z.string().optional(),
          includeArchived: z.boolean().default(true),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => listMedicines(ctx.accountId, input)),

  getById: protectedProcedure
    .input(z.object({ medicineId: z.string().min(1) }))
    .query(({ ctx, input }) => getMedicineById(ctx.accountId, input.medicineId)),

  create: protectedProcedure
    .input(medicineCreateSchema)
    .mutation(({ ctx, input }) => createMedicine(ctx.accountId, input)),

  update: protectedProcedure
    .input(medicineUpdateSchema)
    .mutation(({ ctx, input }) => updateMedicine(ctx.accountId, input)),

  refill: protectedProcedure
    .input(
      z.object({
        medicineId: z.string().min(1),
        addedAmount: z.number().positive().max(100000),
      }),
    )
    .mutation(({ ctx, input }) =>
      refillMedicineStock(ctx.accountId, input.medicineId, input.addedAmount),
    ),

  bulkArchive: protectedProcedure
    .input(
      z.object({
        medicineIds: z.array(z.string().min(1)).min(1).max(100),
        isArchived: z.boolean(),
      }),
    )
    .mutation(({ ctx, input }) =>
      bulkSetArchiveMedicines(ctx.accountId, input.medicineIds, input.isArchived),
    ),

  delete: protectedProcedure
    .input(z.object({ medicineId: z.string().min(1) }))
    .mutation(({ ctx, input }) => deleteMedicine(ctx.accountId, input.medicineId)),
});
