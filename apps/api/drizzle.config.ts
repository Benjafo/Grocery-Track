import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    // Only commands that talk to the database need this; generating migration files does not.
    url: process.env.DATABASE_URL ?? "",
  },
});
