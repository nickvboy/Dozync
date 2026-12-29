import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getServerEnv } from "@/env";
import * as schema from "./schema";

export type AppDatabase = NodePgDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  dozyncPool?: Pool;
  dozyncDb?: AppDatabase;
};

export function getDbPool(): Pool {
  if (!globalForDb.dozyncPool) {
    const env = getServerEnv();
    globalForDb.dozyncPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.NODE_ENV === "production" ? 20 : 10,
      idleTimeoutMillis: 30_000,
    });
  }
  return globalForDb.dozyncPool;
}

export function getDb(): AppDatabase {
  if (!globalForDb.dozyncDb) {
    globalForDb.dozyncDb = drizzle(getDbPool(), { schema });
  }
  return globalForDb.dozyncDb;
}

export async function closeDbPool(): Promise<void> {
  if (globalForDb.dozyncPool) {
    await globalForDb.dozyncPool.end();
    globalForDb.dozyncPool = undefined;
    globalForDb.dozyncDb = undefined;
  }
}

export { schema };
