import { createCallerFactory, createTRPCRouter } from "./trpc";
import { analyticsRouter } from "./routers/analytics";
import { medicationRouter } from "./routers/medication";
import { profileRouter } from "./routers/profile";
import { scheduleRouter } from "./routers/schedule";
import { syncRouter } from "./routers/sync";

export const appRouter = createTRPCRouter({
  profile: profileRouter,
  medication: medicationRouter,
  schedule: scheduleRouter,
  analytics: analyticsRouter,
  sync: syncRouter,
});

export type AppRouter = typeof appRouter;
export const createServerCaller = createCallerFactory(appRouter);
