import type { DatabasePool } from "./pool.js";
import type { RedisClient } from "./redis.js";

export interface ReadinessReport {
  readonly status: "ready" | "not_ready";
  readonly checks: {
    readonly postgres: "ok" | "fail";
    readonly pgvector: "ok" | "fail";
    readonly redis: "ok" | "fail";
  };
}

export async function checkReadiness(
  pool: DatabasePool,
  redis: RedisClient,
): Promise<ReadinessReport> {
  const [postgres, pgvector, redisCheck] = await Promise.all([
    runCheck(() => assertPostgres(pool)),
    runCheck(() => assertPgvector(pool)),
    runCheck(() => assertRedis(redis)),
  ]);
  const checks = { postgres, pgvector, redis: redisCheck };
  const status =
    postgres === "ok" && pgvector === "ok" && redisCheck === "ok"
      ? "ready"
      : "not_ready";
  return { status, checks };
}

async function runCheck(check: () => Promise<void>): Promise<"ok" | "fail"> {
  try {
    await check();
    return "ok";
  } catch {
    return "fail";
  }
}

async function assertPostgres(pool: DatabasePool): Promise<void> {
  const result = await pool.query("SELECT 1 AS ok");
  if (result.rowCount !== 1) {
    throw new Error("postgres_unexpected_result");
  }
}

async function assertPgvector(pool: DatabasePool): Promise<void> {
  const extension = await pool.query(
    "SELECT extname FROM pg_extension WHERE extname = 'vector'",
  );
  if (extension.rowCount !== 1) {
    throw new Error("pgvector_missing");
  }
  await pool.query("SELECT '[1,2,3]'::vector");
}

async function assertRedis(redis: RedisClient): Promise<void> {
  if (redis.status === "wait" || redis.status === "end") {
    await redis.connect();
  }
  const pong = await redis.ping();
  if (pong !== "PONG") {
    throw new Error("redis_unexpected_result");
  }
}
