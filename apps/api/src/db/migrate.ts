// Applies pending SQL migrations from apps/api/drizzle to the database in DATABASE_URL,
// then brings the seed ingredient catalogue up to date.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { syncCatalogue } from "../catalogue/syncCatalogue";
import { loadConfig } from "../config";
import { createDb } from "./client";

const config = loadConfig();
const { pool, db } = createDb(config.DATABASE_URL);

try {
  // fileURLToPath, not URL.pathname: the project path may contain spaces.
  const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
  await migrate(db, { migrationsFolder });
  console.log("Migrations applied.");

  const catalogue = await syncCatalogue(db);
  console.log(
    `Ingredient catalogue in sync: ${catalogue.ingredients} ingredients, ${catalogue.aliases} aliases.`,
  );
} finally {
  await pool.end();
}
