import dotenv from "dotenv";
import path from "path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { assertNotProductionDatabase } from "@/env";

dotenv.config({ path: path.resolve(process.cwd(), ".env.test") });

async function main() {
  const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("TEST_DATABASE_URL is required for test migrations.");
  }

  assertNotProductionDatabase(databaseUrl, "test");

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const db = drizzle(pool);
    const migrationsFolder = path.resolve(process.cwd(), "drizzle");
    await migrate(db, { migrationsFolder });
    console.info("[dozync:migrate:test] Applied SQL migrations to test DB successfully.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(
    "[dozync:migrate:test] Test migration failed:",
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});
