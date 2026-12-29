// Applies pending SQL migrations from apps/api/drizzle to the database in DATABASE_URL.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { loadConfig } from "../config";
import { createDb } from "./client";

const config = loadConfig();
const { pool, db } = createDb(config.DATABASE_URL);

try {
  // fileURLToPath, not URL.pathname: the project path may contain spaces.
  const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
  await migrate(db, { migrationsFolder });
  console.log("Migrations applied.");
} finally {
  await pool.end();
}
