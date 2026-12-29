import dotenv from "dotenv";
import path from "path";
import { assertNotProductionDatabase } from "@/env";

dotenv.config({ path: path.resolve(process.cwd(), ".env.test"), override: true });

if (process.env.DATABASE_URL) {
  assertNotProductionDatabase(process.env.DATABASE_URL, "test");
}
