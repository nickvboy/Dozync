import { z } from "zod";

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DOZYNC_DB_ENV: z.enum(["dev", "test", "prod"]).default("dev"),
  DATABASE_URL: z.string().url("DATABASE_URL must be a valid PostgreSQL connection URL"),
  TEST_DATABASE_URL: z.string().url().optional(),
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  AUTH_URL: z.string().url().optional(),
  AUTH_TRUST_HOST: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  NEXT_PUBLIC_APP_NAME: z.string().default("Dozync"),
  NEXT_PUBLIC_SYNC_PROTOCOL_VERSION: z.string().default("1"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function getServerEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    throw new Error(
      `Invalid Dozync environment configuration: ${JSON.stringify(fieldErrors)}`,
    );
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetCachedEnvForTests(): void {
  cachedEnv = null;
}

/**
 * Runtime safeguard ensuring dev/test commands, seeds, or automated tests
 * never connect to or mutate a production database.
 */
export function assertNotProductionDatabase(
  databaseUrl: string,
  context: "seed" | "test" | "dev-migrate",
): void {
  const dbEnv = process.env.DOZYNC_DB_ENV ?? "dev";
  const nodeEnv = process.env.NODE_ENV ?? "development";

  if (dbEnv === "prod") {
    throw new Error(
      `[SAFETY GUARD] Refusing to run "${context}" while DOZYNC_DB_ENV=prod.`,
    );
  }
  if (context === "test" && nodeEnv === "production") {
    throw new Error(
      `[SAFETY GUARD] Refusing to run test suite when NODE_ENV=production.`,
    );
  }

  let dbName = "";
  try {
    const url = new URL(databaseUrl);
    dbName = url.pathname.replace(/^\//, "");
  } catch {
    throw new Error(`[SAFETY GUARD] Unparseable database URL for "${context}".`);
  }

  if (/(^|[_-])prod(uction)?($|[_-])/i.test(dbName)) {
    throw new Error(
      `[SAFETY GUARD] Refusing to run "${context}" against production-named database "${dbName}".`,
    );
  }

  if (context === "test" && !/test/i.test(dbName)) {
    throw new Error(
      `[SAFETY GUARD] Test runner requires a database name containing "test" (got "${dbName}").`,
    );
  }
}
