import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AUDIT_ACTIONS } from "@universal-brain/domain";
import { listMigrationFiles, migrationChecksum } from "./migrate.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

describe("migration files", () => {
  it("keeps the audit action check aligned with AUDIT_ACTIONS", async () => {
    const sql = await readFile(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../../infrastructure/postgres/migrations/007_audit_source_read.sql",
      ),
      "utf8",
    );
    const listed = [...sql.matchAll(/'([a-z.]+)'/g)].map((match) => match[1]);
    expect(listed).toEqual([...AUDIT_ACTIONS]);
  });

  it("orders zero-padded filenames and hashes the SQL bytes", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ub-migrations-"));
    directories.push(dir);
    await writeFile(path.join(dir, "010_later.sql"), "SELECT 10;\n");
    await writeFile(path.join(dir, "002_middle.sql"), "SELECT 2;\n");
    await writeFile(path.join(dir, "001_first.sql"), "SELECT 1;\n");
    await writeFile(path.join(dir, ".gitkeep"), "");

    const files = await listMigrationFiles(dir);
    expect(files.map((file) => file.version)).toEqual([
      "001_first",
      "002_middle",
      "010_later",
    ]);
    expect(migrationChecksum("SELECT 1;\n")).toHaveLength(64);
    expect(migrationChecksum("SELECT 1;\n")).not.toBe(
      migrationChecksum("SELECT 2;\n"),
    );
  });

  it("rejects a migration filename outside the version pattern", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ub-migrations-"));
    directories.push(dir);
    await writeFile(path.join(dir, "not-a-migration.sql"), "SELECT 1;\n");
    await expect(listMigrationFiles(dir)).rejects.toThrow(
      "migration_filename_rejected:not-a-migration.sql",
    );
  });
});
