import "server-only";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";
import { auth } from "@/server/auth";
import { DomainError } from "@/server/services/account-service";

export interface TRPCContext {
  accountId: string | null;
  email: string | null;
  displayName: string | null;
  role: string | null;
}

export async function createTRPCContext(): Promise<TRPCContext> {
  const session = await auth();
  return {
    accountId: session?.user?.id ?? null,
    email: session?.user?.email ?? null,
    displayName: session?.user?.name ?? null,
    role: session?.user?.role ?? null,
  };
}

const t = initTRPC.context<TRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError: error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

const domainErrorMiddleware = t.middleware(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.cause instanceof DomainError) {
    const err = result.error.cause;
    throw new TRPCError({
      code: err.code,
      message: err.message,
    });
  }
  return result;
});

const enforceAuthenticated = t.middleware(({ ctx, next }) => {
  if (!ctx.accountId) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Sign in to access your Dozync account.",
    });
  }
  return next({
    ctx: {
      accountId: ctx.accountId,
      email: ctx.email ?? "",
      displayName: ctx.displayName ?? "",
      role: ctx.role ?? "PATIENT",
    },
  });
});

export const createTRPCRouter = t.router;
export const createCallerFactory = t.createCallerFactory;
export const publicProcedure = t.procedure.use(domainErrorMiddleware);
export const protectedProcedure = t.procedure.use(domainErrorMiddleware).use(enforceAuthenticated);
