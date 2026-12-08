import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { DatabasePool } from "./pool.js";

const MIGRATION_NAME = /^(\d{3})_([a-z0-9_]+)\.sql$/;
const ADVISORY_LOCK_KEY = 8_142_016;

export interface MigrationFile {
  readonly version: string;
  readonly filename: string;
  readonly sql: string;
}

export function migrationChecksum(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

export async function listMigrationFiles(
  migrationsDir: string,
): Promise<MigrationFile[]> {
  let entries;
  try {
    entries = await readdir(migrationsDir, { withFileTypes: true });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : "unknown";
    throw new Error(`migrations_directory_unreadable:${code}`, {
      cause: error,
    });
  }

  const filenames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name);

  for (const filename of filenames) {
    if (!MIGRATION_NAME.test(filename)) {
      throw new Error(`migration_filename_rejected:${filename}`);
    }
  }

  filenames.sort((left, right) => left.localeCompare(right));
  const files: MigrationFile[] = [];
  for (const filename of filenames) {
    const sql = await readFile(path.join(migrationsDir, filename), "utf8");
    if (sql.trim() === "") {
      throw new Error(`migration_empty:${filename}`);
    }
    files.push({
      version: filename.slice(0, -".sql".length),
      filename,
      sql,
    });
  }
  return files;
}

export async function migrate(
  pool: DatabasePool,
  migrationsDir: string,
): Promise<{ applied: string[] }> {
  const files = await listMigrationFiles(migrationsDir);
  const client = await pool.connect();
  let locked = false;
  try {
    // Session advisory locks release on disconnect; do not cap this wait.
    await client.query("SELECT pg_advisory_lock($1)", [ADVISORY_LOCK_KEY]);
    locked = true;
    await client.query("SET lock_timeout = '5s'");
    try {
      await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

      const applied: string[] = [];
      for (const file of files) {
        const checksum = migrationChecksum(file.sql);
        const existing = await client.query<{ checksum: string }>(
          "SELECT checksum FROM schema_migrations WHERE version = $1",
          [file.version],
        );
        const current = existing.rows[0];
        if (current) {
          if (current.checksum !== checksum) {
            throw new Error(`migration_checksum_mismatch:${file.version}`);
          }
          continue;
        }

        try {
          await client.query("BEGIN");
          await client.query(file.sql);
          await client.query(
            "INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)",
            [file.version, checksum],
          );
          await client.query("COMMIT");
          applied.push(file.version);
        } catch (error) {
          try {
            await client.query("ROLLBACK");
          } catch {
            // The connection may already be unusable.
          }
          throw error;
        }
      }
      return { applied };
    } finally {
      try {
        await client.query("RESET lock_timeout");
      } catch {
        // The connection may already be unusable.
      }
    }
  } finally {
    if (locked) {
      try {
        await client.query("SELECT pg_advisory_unlock($1)", [
          ADVISORY_LOCK_KEY,
        ]);
      } catch {
        // Closing the connection releases the session lock.
      }
    }
    client.release();
  }
}
