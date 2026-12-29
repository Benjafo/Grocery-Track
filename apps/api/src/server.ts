import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createDb } from "./db/client";
import { createProductLookup } from "./products/lookup";

const config = loadConfig();
const { pool } = createDb(config.DATABASE_URL);

const app = buildApp({
  logger: true,
  devRoutes: process.env.NODE_ENV !== "production",
  lookupProduct: createProductLookup({ userAgent: config.PRODUCT_LOOKUP_USER_AGENT }),
  checkDb: async () => {
    await pool.query("select 1");
    return true;
  },
});

async function shutdown() {
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
