import { sql } from "drizzle-orm";
import type { Db } from "../src/db/client";

const DEFAULT_TEST_DATABASE_URL = "postgres://grocery:grocery@localhost:5432/grocery_test";

/**
 * The database the API tests use. Tests empty every table, so this refuses any
 * database whose name does not end in "_test".
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  const name = new URL(url).pathname.slice(1);
  if (!name.endsWith("_test")) {
    throw new Error(
      `Refusing to run tests against database "${name}": its name must end in "_test".`,
    );
  }
  return url;
}

/**
 * Empties every table that holds account or household data. Add new such tables
 * here as migrations introduce them. The global ingredient catalogue is left in
 * place: it is reference data loaded once by the test setup. Ingredients that a
 * test caused to be created automatically (unreviewed ones) are removed.
 */
export async function resetDb(db: Db): Promise<void> {
  await db.execute(
    sql`truncate table llm_usage, cart_items, product_overrides, products, recipe_sources, period_extras, period_recipes, periods, recipe_ingredients, recipes, pantry_items, household_invites, email_tokens, sessions, users, households restart identity cascade`,
  );
  await db.execute(sql`delete from ingredients where not reviewed`);
}
