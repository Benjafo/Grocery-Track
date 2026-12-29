// Creates the development test account in the database in DATABASE_URL.
// Development only: the account's password is public, so this refuses to run in production.
import { loadConfig } from "../config";
import { createDb } from "./client";
import { seedTestAccount, TEST_ACCOUNT } from "./seedTestAccount";

if (process.env.NODE_ENV === "production") {
  console.error("Refusing to create the test account: NODE_ENV is production.");
  process.exit(1);
}

const config = loadConfig();
const { pool, db } = createDb(config.DATABASE_URL);

try {
  const outcome = await seedTestAccount(db);
  console.log(
    outcome === "created"
      ? "Test account created."
      : "Test account already existed: password reset, sessions ended.",
  );
  console.log(`  Email:    ${TEST_ACCOUNT.email}`);
  console.log(`  Password: ${TEST_ACCOUNT.password}`);
} finally {
  await pool.end();
}
