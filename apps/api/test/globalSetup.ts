// Runs once before the API tests: makes sure the test database exists, is migrated,
// and holds the seed ingredient catalogue.
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { syncCatalogue } from "../src/catalogue/syncCatalogue";
import { createDb } from "../src/db/client";
import { testDatabaseUrl } from "./testDb";

export default async function globalSetup(): Promise<void> {
  const url = testDatabaseUrl();
  const databaseName = new URL(url).pathname.slice(1);

  // Connect to the server's maintenance database to create the test database if needed.
  const adminUrl = new URL(url);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  try {
    await admin.connect();
  } catch (cause) {
    throw new Error(
      `The API tests need Postgres at ${adminUrl.host}. Start it with "docker compose up -d db".`,
      { cause },
    );
  }
  try {
    const existing = await admin.query("select 1 from pg_database where datname = $1", [
      databaseName,
    ]);
    if (existing.rowCount === 0) {
      // The name is validated by testDatabaseUrl and quoted here; it cannot be a parameter.
      await admin.query(`create database "${databaseName.replaceAll('"', '""')}"`);
    }
  } finally {
    await admin.end();
  }

  const { pool, db } = createDb(url);
  try {
    await migrate(db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
    // The ingredient catalogue is global reference data, loaded the same way as in
    // development and production. Tests read it; `resetDb` does not empty it.
    await syncCatalogue(db);
  } finally {
    await pool.end();
  }
}
