import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

/** Opens a connection pool and wraps it with Drizzle. The caller owns the pool and must end it. */
export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  const db = drizzle({ client: pool, schema });
  return { pool, db };
}

export type Db = ReturnType<typeof createDb>["db"];

/** The handle inside `db.transaction`. Takes the same queries as `Db`. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
