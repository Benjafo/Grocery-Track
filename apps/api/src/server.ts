import { buildApp } from "./app";
import { loadConfig } from "./config";
import { createDb } from "./db/client";
import { createDevOutbox } from "./email/sender";
import { createProductLookup } from "./products/lookup";

const config = loadConfig();
const production = config.NODE_ENV === "production";

if (production) {
  // The real email provider is wired in at milestone M8. Until then, refuse to start
  // rather than run a public sign-up that silently sends no verification emails.
  throw new Error("Production email sending is not configured yet (milestone M8).");
}

const { pool, db } = createDb(config.DATABASE_URL);

// Development: emails stay on this machine, in the log and at /api/dev/emails.
const outbox = createDevOutbox((email) => {
  console.log(`\n--- email to ${email.to}: ${email.subject} ---\n${email.text}\n---\n`);
});

const app = buildApp({
  logger: true,
  trustProxy: config.TRUST_PROXY,
  devRoutes: !production,
  devOutbox: outbox,
  checkDb: async () => {
    await pool.query("select 1");
    return true;
  },
  accounts: {
    db,
    sendEmail: outbox.send,
    appOrigin: config.APP_ORIGIN ?? null,
    cookieSecure: config.COOKIE_SECURE,
  },
  lookupProduct: createProductLookup({ userAgent: config.PRODUCT_LOOKUP_USER_AGENT }),
});

async function shutdown() {
  await app.close();
  await pool.end();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
