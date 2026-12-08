import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "@universal-brain/config";
import {
  checkReadiness,
  createPool,
  createRedis,
  migrate,
  migrationChecksum,
  type DatabasePool,
  type RedisClient,
} from "@universal-brain/database";

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const hasDependencies = Boolean(databaseUrl && redisUrl);
const required = process.env.REQUIRE_INTEGRATION === "1";
const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../infrastructure/postgres/migrations",
);

if (!hasDependencies) {
  describe.skipIf(!required)("foundation integration", () => {
    it("requires DATABASE_URL and REDIS_URL", () => {
      throw new Error(
        "REQUIRE_INTEGRATION=1 requires DATABASE_URL and REDIS_URL",
      );
    });
  });
} else {
  const config = loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    MIGRATIONS_DIR: migrationsDir,
  });
  const pool = createPool(config.databaseUrl);
  const redis = createRedis(config.redisUrl, "probe");

  afterAll(async () => {
    await pool.end();
    redis.disconnect();
  });

  describe("foundation integration", () => {
    it("applies migrations idempotently and enables pgvector", async () => {
      await migrate(pool, migrationsDir);
      const second = await migrate(pool, migrationsDir);
      expect(second.applied).toEqual([]);

      const versions = await pool.query<{ version: string }>(
        "SELECT version FROM schema_migrations ORDER BY version",
      );
      expect(versions.rows.map((row) => row.version)).toContain(
        "001_foundation",
      );

      const vector = await pool.query<{ value: string }>(
        "SELECT '[1,2,3]'::vector::text AS value",
      );
      expect(vector.rows[0]?.value).toContain("1");
    });

    it("rejects a changed checksum and leaves the applied migration intact", async () => {
      const sql = await readFile(
        path.join(migrationsDir, "001_foundation.sql"),
        "utf8",
      );
      const checksum = migrationChecksum(sql);
      await pool.query(
        "UPDATE schema_migrations SET checksum = $1 WHERE version = $2",
        ["deadbeef", "001_foundation"],
      );
      try {
        await expect(migrate(pool, migrationsDir)).rejects.toThrow(
          "migration_checksum_mismatch:001_foundation",
        );
      } finally {
        await pool.query(
          "UPDATE schema_migrations SET checksum = $1 WHERE version = $2",
          [checksum, "001_foundation"],
        );
      }
    });

    it("reads a committed marker from a new connection", async () => {
      const id = randomUUID();
      await pool.query(
        "INSERT INTO persistence_markers (id, label) VALUES ($1, $2)",
        [id, "itest-reconnect"],
      );
      const second: DatabasePool = createPool(config.databaseUrl);
      try {
        const found = await second.query<{ label: string }>(
          "SELECT label FROM persistence_markers WHERE id = $1",
          [id],
        );
        expect(found.rows[0]?.label).toBe("itest-reconnect");
      } finally {
        await second.end();
        await pool.query("DELETE FROM persistence_markers WHERE id = $1", [id]);
      }
    });

    it("reports ready when postgres, pgvector, and redis respond", async () => {
      const client: RedisClient = redis;
      const report = await checkReadiness(pool, client);
      expect(report).toEqual({
        status: "ready",
        checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
      });
    });
  });
}
