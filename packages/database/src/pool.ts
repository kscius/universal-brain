import pg from "pg";

const { Pool } = pg;

export type DatabasePool = pg.Pool;

export function createPool(databaseUrl: string): DatabasePool {
  const pool = new Pool({
    connectionString: databaseUrl,
    application_name: "universal-brain",
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });
  pool.on("error", (error: Error) => {
    process.stderr.write(`pool_idle_client_error name=${error.name}\n`);
  });
  return pool;
}
