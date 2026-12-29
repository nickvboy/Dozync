import "dotenv/config";
import path from "path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { assertNotProductionDatabase } from "@/env";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for migrations.");
  }

  const allowProd = process.env.DOZYNC_ALLOW_PROD_MIGRATE === "true";
  if (!allowProd) {
    assertNotProductionDatabase(databaseUrl, "dev-migrate");
  }

  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const db = drizzle(pool);
    const migrationsFolder = path.resolve(process.cwd(), "drizzle");
    await migrate(db, { migrationsFolder });
    console.info("[dozync:migrate] Applied SQL migrations successfully.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[dozync:migrate] Migration failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
