import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  createBackup,
  createBackupPool,
  exportOrganization,
  restoreBackup,
} from "@universal-brain/backup-engine";
import { loadConfig } from "@universal-brain/config";
import {
  createPool,
  migrate,
  type DatabasePool,
} from "@universal-brain/database";
import { objectRelativePath, sha256Hex } from "@universal-brain/domain";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const hasDependencies = Boolean(databaseUrl && redisUrl);
const required = process.env.REQUIRE_INTEGRATION === "1";
const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../infrastructure/postgres/migrations",
);

if (!hasDependencies) {
  describe.skipIf(!required)("backup integration", () => {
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
    OBJECT_STORE_PATH: "/tmp/ub-backup-objects",
    BACKUP_PATH: "/tmp/ub-backup-sets",
  });
  const pool = createPool(config.databaseUrl);
  const backupPool = createBackupPool(config.databaseUrl);

  afterAll(async () => {
    await pool.end();
    await backupPool.end();
  });

  describe("backup integration", () => {
    it("restores jsonb, text arrays, self-links, and object bytes", async () => {
      const roots = await freshRoots();
      const objects = createFilesystemObjectStore(roots.objectRoot);
      await migrate(pool, migrationsDir);
      const fixture = await insertFixture(pool, objects);
      try {
        await writeFile(
          path.join(roots.objectRoot, "junk.txt"),
          "unreferenced",
        );

        const backup = await createBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          retention: 7,
        });
        const manifestText = await readFile(
          path.join(roots.backupRoot, backup.backupId, "manifest.json"),
          "utf8",
        );
        expect(manifestText).not.toContain(fixture.keyHash);
        expect(manifestText).not.toContain("postgres://");
        expect(manifestText).not.toContain("key_hash");
        expect(JSON.parse(manifestText).objectCount).toBe(3);

        await pool.query("DELETE FROM organizations WHERE id = $1", [
          fixture.orgA,
        ]);
        await objects.remove(fixture.onlyA);

        await restoreBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          backupId: backup.backupId,
        });

        const restored = await pool.query<{
          scopes: string[];
          payload: { keep: boolean };
          conflict_with: string;
          created_at: Date;
        }>(
          `SELECT k.scopes, o.payload, n.conflict_with, org.created_at
         FROM api_keys k
         JOIN outbox_events o ON o.project_id = $2
         JOIN knowledge_records n ON n.id = $3
         JOIN organizations org ON org.id = k.organization_id
         WHERE k.organization_id = $1`,
          [fixture.orgA, fixture.projectA, fixture.knowledgeB],
        );
        expect(restored.rows[0]?.scopes.sort()).toEqual(["admin", "read"]);
        expect(restored.rows[0]?.payload).toEqual({ keep: true });
        expect(restored.rows[0]?.conflict_with).toBe(fixture.knowledgeA);
        expect(restored.rows[0]?.created_at.toISOString()).toBe(
          fixture.createdAt,
        );
        const restoredAudit = await pool.query<{ id: string }>(
          "SELECT id FROM audit_events WHERE id = $1",
          [fixture.auditA],
        );
        expect(restoredAudit.rows[0]?.id).toBe(fixture.auditA);
        expect(sha256Hex(await objects.read(fixture.onlyA))).toBe(
          fixture.onlyA,
        );
      } finally {
        await pool.query(
          "DELETE FROM organizations WHERE id = ANY($1::uuid[])",
          [[fixture.orgA, fixture.orgB]],
        );
        await rm(roots.objectRoot, { recursive: true, force: true });
        await rm(roots.backupRoot, { recursive: true, force: true });
      }
    });

    it("exports one organization and refuses a corrupt backup before truncate", async () => {
      const roots = await freshRoots();
      const objects = createFilesystemObjectStore(roots.objectRoot);
      await migrate(pool, migrationsDir);
      const fixture = await insertFixture(pool, objects);
      const exported = await exportOrganization({
        pool: backupPool,
        objects,
        objectRoot: roots.objectRoot,
        backupRoot: roots.backupRoot,
        organizationId: fixture.orgA,
      });
      const exportDir = path.join(
        roots.backupRoot,
        "exports",
        exported.exportId,
      );
      const dumped = await readFile(
        path.join(exportDir, "tables", "projects.jsonl"),
        "utf8",
      );
      expect(dumped).not.toContain(fixture.projectB);
      expect(dumped).not.toContain(fixture.orgB);
      const allTables = await readFile(
        path.join(exportDir, "tables", "organizations.jsonl"),
        "utf8",
      );
      expect(allTables).not.toContain(fixture.orgB);
      const exportedAudit = await readFile(
        path.join(exportDir, "tables", "audit_events.jsonl"),
        "utf8",
      );
      expect(exportedAudit).toContain(fixture.auditA);
      expect(exportedAudit).not.toContain(fixture.auditB);
      expect(exportedAudit).not.toContain(fixture.orgB);
      await expect(
        readFile(
          path.join(exportDir, "objects", objectRelativePath(fixture.onlyB)),
        ),
      ).rejects.toThrow();
      expect(
        sha256Hex(
          await readFile(
            path.join(exportDir, "objects", objectRelativePath(fixture.shared)),
          ),
        ),
      ).toBe(fixture.shared);

      const backup = await createBackup({
        pool: backupPool,
        objects,
        objectRoot: roots.objectRoot,
        backupRoot: roots.backupRoot,
        retention: 7,
      });
      const sentinel = randomUUID();
      await pool.query(
        "INSERT INTO organizations (id, name) VALUES ($1, 'sentinel')",
        [sentinel],
      );
      const backed = path.join(
        roots.backupRoot,
        backup.backupId,
        "objects",
        objectRelativePath(fixture.shared),
      );
      const bytes = await readFile(backed);
      bytes[0] = bytes[0] === undefined ? 1 : bytes[0] ^ 0xff;
      await writeFile(backed, bytes);
      await expect(
        restoreBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          backupId: backup.backupId,
        }),
      ).rejects.toThrow("backup_checksum_mismatch");
      const still = await pool.query(
        "SELECT name FROM organizations WHERE id = $1",
        [sentinel],
      );
      expect(still.rows[0]?.name).toBe("sentinel");
      await pool.query("DELETE FROM organizations WHERE id = $1", [sentinel]);
      await pool.query("DELETE FROM organizations WHERE id = ANY($1::uuid[])", [
        [fixture.orgA, fixture.orgB],
      ]);
      await rm(roots.objectRoot, { recursive: true, force: true });
      await rm(roots.backupRoot, { recursive: true, force: true });
    });

    it("restores a sealed backup and keeps the database when the key is wrong", async () => {
      const roots = await freshRoots();
      const objects = createFilesystemObjectStore(roots.objectRoot);
      await migrate(pool, migrationsDir);
      const fixture = await insertFixture(pool, objects);
      const key = new Uint8Array(32).fill(4);
      try {
        const backup = await createBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          retention: 7,
          encryptionKey: key,
        });
        const marker = JSON.parse(
          await readFile(
            path.join(roots.backupRoot, backup.backupId, "encryption.json"),
            "utf8",
          ),
        ) as { v: number; alg: string };
        expect(marker).toEqual({ v: 1, alg: "aes-256-gcm" });
        const sealedManifest = await readFile(
          path.join(roots.backupRoot, backup.backupId, "manifest.json"),
        );
        expect(sealedManifest.subarray(0, 4).toString("utf8")).toBe("ubk1");
        expect(sealedManifest.toString("utf8")).not.toContain(fixture.keyHash);

        await expect(
          restoreBackup({
            pool: backupPool,
            objects,
            objectRoot: roots.objectRoot,
            backupRoot: roots.backupRoot,
            backupId: backup.backupId,
            encryptionKey: new Uint8Array(32).fill(5),
          }),
        ).rejects.toThrow("backup_key_rejected");
        const kept = await pool.query(
          "SELECT id FROM organizations WHERE id = $1",
          [fixture.orgA],
        );
        expect(kept.rowCount).toBe(1);

        await pool.query("DELETE FROM organizations WHERE id = $1", [
          fixture.orgA,
        ]);
        await restoreBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          backupId: backup.backupId,
          encryptionKey: key,
        });
        const restored = await pool.query(
          "SELECT id FROM organizations WHERE id = $1",
          [fixture.orgA],
        );
        expect(restored.rowCount).toBe(1);

        const plain = await createBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          retention: 7,
        });
        await restoreBackup({
          pool: backupPool,
          objects,
          objectRoot: roots.objectRoot,
          backupRoot: roots.backupRoot,
          backupId: plain.backupId,
          encryptionKey: key,
        });
        const plainRestored = await pool.query(
          "SELECT id FROM organizations WHERE id = $1",
          [fixture.orgA],
        );
        expect(plainRestored.rowCount).toBe(1);
      } finally {
        await pool.query(
          "DELETE FROM organizations WHERE id = ANY($1::uuid[])",
          [[fixture.orgA, fixture.orgB]],
        );
        await rm(roots.objectRoot, { recursive: true, force: true });
        await rm(roots.backupRoot, { recursive: true, force: true });
      }
    });
  });
}

async function freshRoots(): Promise<{
  objectRoot: string;
  backupRoot: string;
}> {
  const parent = await mkdtemp(path.join(os.tmpdir(), "ub-m5-"));
  const objectRoot = path.join(parent, "objects");
  const backupRoot = path.join(parent, "backups");
  return { objectRoot, backupRoot };
}

async function insertFixture(
  pool: DatabasePool,
  objects: ReturnType<typeof createFilesystemObjectStore>,
): Promise<{
  orgA: string;
  orgB: string;
  projectA: string;
  projectB: string;
  knowledgeA: string;
  knowledgeB: string;
  keyHash: string;
  shared: string;
  onlyA: string;
  onlyB: string;
  auditA: string;
  auditB: string;
  createdAt: string;
}> {
  const orgA = randomUUID();
  const orgB = randomUUID();
  const workspaceA = randomUUID();
  const workspaceB = randomUUID();
  const projectA = randomUUID();
  const projectB = randomUUID();
  const agentA = randomUUID();
  const sessionA = randomUUID();
  const sourceA = randomUUID();
  const sourceSharedA = randomUUID();
  const sourceB = randomUUID();
  const sourceSharedB = randomUUID();
  const eventA = randomUUID();
  const ingestionA = randomUUID();
  const outboxA = randomUUID();
  const knowledgeA = randomUUID();
  const knowledgeB = randomUUID();
  const keyA = randomUUID();
  const auditA = randomUUID();
  const auditB = randomUUID();
  const keyHash =
    randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  const sharedBytes = new TextEncoder().encode("shared-object");
  const onlyABytes = new TextEncoder().encode("only-a-object");
  const onlyBBytes = new TextEncoder().encode("only-b-object");
  const shared = (await objects.put(sharedBytes)).sha256;
  const onlyA = (await objects.put(onlyABytes)).sha256;
  const onlyB = (await objects.put(onlyBBytes)).sha256;
  await pool.query(
    `INSERT INTO organizations (id, name) VALUES ($1, 'org-a'), ($2, 'org-b')`,
    [orgA, orgB],
  );
  await pool.query(
    `INSERT INTO workspaces (id, organization_id, name)
     VALUES ($1, $2, 'ws-a'), ($3, $4, 'ws-b')`,
    [workspaceA, orgA, workspaceB, orgB],
  );
  await pool.query(
    `INSERT INTO projects (id, workspace_id, name)
     VALUES ($1, $2, 'proj-a'), ($3, $4, 'proj-b')`,
    [projectA, workspaceA, projectB, workspaceB],
  );
  await pool.query(
    `INSERT INTO agents (id, project_id, name, provider)
     VALUES ($1, $2, 'agent', 'test')`,
    [agentA, projectA],
  );
  await pool.query(
    `INSERT INTO sessions (id, project_id, agent_id) VALUES ($1, $2, $3)`,
    [sessionA, projectA, agentA],
  );
  await pool.query(
    `INSERT INTO source_objects (id, project_id, sha256, size_bytes, media_type)
     VALUES ($1, $2, $3, $4, 'text/plain'),
            ($5, $2, $6, $7, 'text/plain'),
            ($8, $9, $10, $11, 'text/plain'),
            ($12, $9, $6, $7, 'text/plain')`,
    [
      sourceA,
      projectA,
      onlyA,
      onlyABytes.byteLength,
      sourceSharedA,
      shared,
      sharedBytes.byteLength,
      sourceB,
      projectB,
      onlyB,
      onlyBBytes.byteLength,
      sourceSharedB,
    ],
  );
  await pool.query(
    `INSERT INTO events (id, session_id, project_id, source_object_id, kind, position)
     VALUES ($1, $2, $3, $4, 'message', 1)`,
    [eventA, sessionA, projectA, sourceA],
  );
  await pool.query(
    `INSERT INTO ingestion_requests (
       id, project_id, session_id, idempotency_key, request_sha256, status,
       source_object_id, event_id
     ) VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7)`,
    [
      ingestionA,
      projectA,
      sessionA,
      `key-${ingestionA}`,
      onlyA,
      sourceA,
      eventA,
    ],
  );
  await pool.query(
    `INSERT INTO outbox_events (id, ingestion_id, project_id, event_type, payload, status)
     VALUES ($1, $2, $3, 'ingest', '{"keep":true}'::jsonb, 'pending')`,
    [outboxA, ingestionA, projectA],
  );
  await pool.query(
    `INSERT INTO api_keys (id, organization_id, name, key_hash, scopes)
     VALUES ($1, $2, 'admin', $3, ARRAY['admin','read']::text[])`,
    [keyA, orgA, keyHash],
  );
  await pool.query(
    `INSERT INTO audit_events (id, organization_id, actor_key_id, action, target_id)
     VALUES ($1, $2, $3, 'key.created', $3),
            ($4, $5, NULL, 'organization.bootstrapped', $5)`,
    [auditA, orgA, keyA, auditB, orgB],
  );
  await pool.query(
    `INSERT INTO knowledge_records (
       id, project_id, layer, statement, epistemic_status, confidence,
       extractor_name, extractor_version, source_object_id, event_id
     ) VALUES
       ($1, $2, 'episodic', 'alpha', 'observed', 1, 'rules', 'v1', $3, $4),
       ($5, $2, 'episodic', 'beta', 'observed', 1, 'rules', 'v1', $3, $4)`,
    [knowledgeA, projectA, sourceA, eventA, knowledgeB],
  );
  await pool.query(
    `UPDATE knowledge_records SET conflict_with = $1 WHERE id = $2`,
    [knowledgeA, knowledgeB],
  );
  const created = await pool.query<{ created_at: Date }>(
    "SELECT created_at FROM organizations WHERE id = $1",
    [orgA],
  );
  return {
    orgA,
    orgB,
    projectA,
    projectB,
    knowledgeA,
    knowledgeB,
    keyHash,
    shared,
    onlyA,
    onlyB,
    auditA,
    auditB,
    createdAt: created.rows[0]?.created_at.toISOString() ?? "",
  };
}
