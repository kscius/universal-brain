import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/api/src/app.js";
import { loadConfig } from "@universal-brain/config";
import {
  OUTBOX_LIST_KEY,
  createCanonicalStore,
  createPool,
  createRedis,
  migrate,
  publishOutboxMessage,
} from "@universal-brain/database";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { dispatchOutbox } from "@universal-brain/ingestion-engine";
import {
  generateApiKey,
  hashApiKey,
  parseApiKeyHeader,
} from "@universal-brain/domain";

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const hasDependencies = Boolean(databaseUrl && redisUrl);
const required = process.env.REQUIRE_INTEGRATION === "1";
const migrationsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../infrastructure/postgres/migrations",
);

if (!hasDependencies) {
  describe.skipIf(!required)("canonical ingestion integration", () => {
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
    INGEST_MAX_BYTES: "1048576",
  });
  const pool = createPool(config.databaseUrl);
  const reader = createPool(config.databaseUrl);
  const redis = createRedis(config.redisUrl, "probe");
  const store = createCanonicalStore(pool);
  let objectRoot = "";

  afterAll(async () => {
    if (objectRoot) await rm(objectRoot, { recursive: true, force: true });
    await pool.end();
    await reader.end();
    redis.disconnect();
  });

  describe("canonical ingestion integration", () => {
    it("persists scope, bytes, idempotency, and a retryable outbox", async () => {
      objectRoot = await mkdtemp(path.join(os.tmpdir(), "ub-m1-"));
      const objects = createFilesystemObjectStore(objectRoot);
      await migrate(pool, migrationsDir);
      const again = await migrate(pool, migrationsDir);
      expect(again.applied).toEqual([]);

      const organization = await store.createOrganization({
        id: randomUUID(),
        name: "M1 org",
      });
      const workspace = await store.createWorkspace({
        id: randomUUID(),
        organizationId: organization.id,
        name: "M1 workspace",
      });
      expect(workspace).not.toBeNull();
      if (!workspace) return;

      const projectIds: string[] = [];
      for (const name of ["One", "Two", "Three"]) {
        const project = await store.createProject({
          id: randomUUID(),
          organizationId: organization.id,
          workspaceId: workspace.id,
          name,
        });
        expect(project).not.toBeNull();
        if (project) projectIds.push(project.id);
      }
      const firstPage = await store.listProjects({
        organizationId: organization.id,
        workspaceId: workspace.id,
        limit: 2,
        cursor: null,
      });
      expect(firstPage?.items).toHaveLength(2);
      expect(firstPage?.nextCursor).toEqual(expect.any(String));
      const secondPage = await store.listProjects({
        organizationId: organization.id,
        workspaceId: workspace.id,
        limit: 2,
        cursor: firstPage?.nextCursor ? decode(firstPage.nextCursor) : null,
      });
      expect(secondPage?.items).toHaveLength(1);

      const projectId = projectIds[0];
      if (!projectId) throw new Error("project_missing");
      const agent = await store.createAgent({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        projectId,
        name: "Cursor",
        provider: "cursor",
      });
      const session = await store.createSession({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        projectId,
        agentId: agent?.id ?? "",
        externalId: "ext-1",
      });
      expect(session).not.toBeNull();
      if (!session) return;

      const server = buildApp({
        checkReady: async () => ({
          status: "ready",
          checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
        }),
        service: {
          name: "universal-brain",
          version: "0.1.0",
          milestone: "M5",
          llmProviders: [],
        },
        ingestion: { maxBytes: config.ingestMaxBytes, objects, store },
        access: {
          authenticate: async (authorization) => {
            const secret = parseApiKeyHeader(authorization);
            if (!secret) return null;
            return store.findActiveKeyByHash(hashApiKey(secret));
          },
        },
      });
      const generated = generateApiKey();
      const key = await store.createApiKey({
        id: randomUUID(),
        organizationId: organization.id,
        name: "integration",
        keyHash: generated.keyHash,
        scopes: ["admin"],
      });
      const auth = { authorization: `Bearer ${generated.secret}` };
      const scope = `/api/v1/organizations/${organization.id}/workspaces/${workspace.id}/projects/${projectId}`;
      const payload = {
        sessionId: session.id,
        mediaType: "text/plain",
        filename: "note.txt",
        contentBase64: Buffer.from("hello m1").toString("base64"),
      };
      const created = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: { ...auth, "idempotency-key": "import-1" },
        payload,
      });
      expect(created.statusCode).toBe(201);
      const createdBody = created.json<{
        id: string;
        replayed: boolean;
        sha256: string;
        sourceObjectId: string;
      }>();
      expect(createdBody.replayed).toBe(false);
      expect(created.body).not.toContain(objectRoot);

      const replay = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: { ...auth, "idempotency-key": "import-1" },
        payload,
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toMatchObject({
        id: createdBody.id,
        replayed: true,
      });

      const conflict = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: { ...auth, "idempotency-key": "import-1" },
        payload: {
          ...payload,
          contentBase64: Buffer.from("other").toString("base64"),
        },
      });
      expect(conflict.statusCode).toBe(409);
      expect(conflict.json()).toEqual({ error: "idempotency_conflict" });

      const secret = "api_key=this-is-long-enough";
      const rejected = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: { ...auth, "idempotency-key": "import-secret" },
        payload: {
          ...payload,
          contentBase64: Buffer.from(secret).toString("base64"),
        },
      });
      expect(rejected.statusCode).toBe(422);
      expect(rejected.body).not.toContain(secret);

      const content = await server.inject({
        method: "GET",
        url: `${scope}/source-objects/${createdBody.sourceObjectId}/content`,
        headers: auth,
      });
      expect(content.statusCode).toBe(200);
      expect(content.body).toBe("hello m1");
      expect(content.headers["x-content-sha256"]).toBe(createdBody.sha256);
      expect(content.body).not.toContain(objectRoot);

      const other = await store.createOrganization({
        id: randomUUID(),
        name: "Other org",
      });
      const denied = await server.inject({
        method: "GET",
        url: `/api/v1/organizations/${other.id}/workspaces/${workspace.id}/projects`,
        headers: auth,
      });
      expect(denied.statusCode).toBe(404);
      expect(denied.json()).toEqual({ error: "scope_not_found" });

      expect(await store.revokeApiKey(organization.id, key.id)).toBe(true);
      const revoked = await server.inject({
        method: "GET",
        url: `${scope}/sessions`,
        headers: auth,
      });
      expect(revoked.statusCode).toBe(401);

      const seen = await reader.query<{ id: string }>(
        "SELECT id FROM ingestion_requests WHERE id = $1",
        [createdBody.id],
      );
      expect(seen.rows[0]?.id).toBe(createdBody.id);

      const failed = await dispatchOutbox(
        store,
        async () => {
          throw new Error("redis_down");
        },
        10,
      );
      expect(failed.released).toBeGreaterThan(0);
      const afterFailure = await store.getIngestion(
        {
          organizationId: organization.id,
          workspaceId: workspace.id,
          projectId,
        },
        createdBody.id,
      );
      expect(afterFailure?.outboxStatus).toBe("pending");

      const published = await dispatchOutbox(
        store,
        (message) => publishOutboxMessage(redis, message),
        10,
      );
      expect(published.dispatched).toBeGreaterThan(0);
      const queued = await redis.lrange(OUTBOX_LIST_KEY, 0, 20);
      expect(queued.some((entry) => entry.includes(createdBody.id))).toBe(true);
      for (const entry of queued) {
        if (entry.includes(createdBody.id)) {
          await redis.lrem(OUTBOX_LIST_KEY, 1, entry);
        }
      }

      await pool.query("DELETE FROM organizations WHERE id = ANY($1::uuid[])", [
        [organization.id, other.id],
      ]);
      await server.close();
    });

    it("rotates a key, rejects the old secret, and writes one audit row", async () => {
      await migrate(pool, migrationsDir);
      const organization = await store.createOrganization({
        id: randomUUID(),
        name: "Rotate org",
      });
      const other = await store.createOrganization({
        id: randomUUID(),
        name: "Rotate other",
      });
      const generated = generateApiKey();
      const key = await store.createApiKey({
        id: randomUUID(),
        organizationId: organization.id,
        name: "rotating",
        keyHash: generated.keyHash,
        scopes: ["admin"],
      });
      const server = buildApp({
        checkReady: async () => ({
          status: "ready",
          checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
        }),
        service: {
          name: "universal-brain",
          version: "0.1.0",
          milestone: "M5",
          llmProviders: [],
        },
        ingestion: {
          maxBytes: config.ingestMaxBytes,
          objects: {
            put: async () => ({
              sha256: "a".repeat(64),
              size: 1,
              created: true,
            }),
            read: async () => new Uint8Array(),
            remove: async () => undefined,
          },
          store,
        },
        access: {
          authenticate: async (authorization) => {
            const secret = parseApiKeyHeader(authorization);
            if (!secret) return null;
            return store.findActiveKeyByHash(hashApiKey(secret));
          },
        },
      });
      const rotated = await server.inject({
        method: "POST",
        url: `/api/v1/organizations/${organization.id}/keys/${key.id}/rotate`,
        headers: { authorization: `Bearer ${generated.secret}` },
      });
      expect(rotated.statusCode).toBe(201);
      const body = rotated.json<{
        id: string;
        name: string;
        scopes: string[];
        apiKey: string;
      }>();
      expect(body.id).not.toBe(key.id);
      expect(body.name).toBe("rotating");
      expect(body.scopes).toEqual(["admin"]);
      expect(body.apiKey.startsWith("ub_")).toBe(true);
      expect(rotated.body).not.toContain(generated.keyHash);

      const oldDenied = await server.inject({
        method: "GET",
        url: `/api/v1/organizations/${organization.id}/audit`,
        headers: { authorization: `Bearer ${generated.secret}` },
      });
      expect(oldDenied.statusCode).toBe(401);

      const listed = await server.inject({
        method: "GET",
        url: `/api/v1/organizations/${organization.id}/audit`,
        headers: { authorization: `Bearer ${body.apiKey}` },
      });
      expect(listed.statusCode).toBe(200);
      expect(listed.json()).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            action: "key.rotated",
            targetId: key.id,
          }),
        ]),
      });

      const foreign = await server.inject({
        method: "GET",
        url: `/api/v1/organizations/${other.id}/audit`,
        headers: { authorization: `Bearer ${body.apiKey}` },
      });
      expect(foreign.statusCode).toBe(404);

      const audits = await reader.query<{ action: string }>(
        `SELECT action FROM audit_events
         WHERE organization_id = $1 AND action = 'key.rotated' AND target_id = $2`,
        [organization.id, key.id],
      );
      expect(audits.rows).toHaveLength(1);

      await pool.query("DELETE FROM organizations WHERE id = ANY($1::uuid[])", [
        [organization.id, other.id],
      ]);
      await server.close();
    });
  });
}

function decode(cursor: string): { createdAt: string; id: string } {
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = text.lastIndexOf("|");
  return {
    createdAt: text.slice(0, separator),
    id: text.slice(separator + 1),
  };
}
