import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/api/src/app.js";
import { loadConfig } from "@universal-brain/config";
import {
  createCanonicalStore,
  createKnowledgeStore,
  createPool,
  migrate,
} from "@universal-brain/database";
import { extractPending } from "@universal-brain/ingestion-engine";
import {
  generateApiKey,
  hashApiKey,
  parseApiKeyHeader,
} from "@universal-brain/domain";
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
  describe.skipIf(!required)("ingestion journey", () => {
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
  const store = createCanonicalStore(pool);
  const knowledge = createKnowledgeStore(pool);
  let objectRoot = "";

  afterAll(async () => {
    if (objectRoot) await rm(objectRoot, { recursive: true, force: true });
    await pool.end();
  });

  describe("ingestion journey", () => {
    it("rejects a missing bearer, then cites one extracted fact", async () => {
      objectRoot = await mkdtemp(path.join(os.tmpdir(), "ub-journey-"));
      const objects = createFilesystemObjectStore(objectRoot);
      await migrate(pool, migrationsDir);
      const organization = await store.createOrganization({
        id: randomUUID(),
        name: "Journey org",
      });
      const workspace = await store.createWorkspace({
        id: randomUUID(),
        organizationId: organization.id,
        name: "Journey workspace",
      });
      if (!workspace) throw new Error("workspace_missing");
      const project = await store.createProject({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        name: "Journey project",
      });
      if (!project) throw new Error("project_missing");
      const agent = await store.createAgent({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        projectId: project.id,
        name: "custom",
        provider: "custom",
      });
      if (!agent) throw new Error("agent_missing");
      const session = await store.createSession({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        projectId: project.id,
        agentId: agent.id,
        externalId: "journey-session",
      });
      if (!session) throw new Error("session_missing");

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
        knowledge,
        access: {
          authenticate: async (authorization) => {
            const secret = parseApiKeyHeader(authorization);
            if (!secret) return null;
            return store.findActiveKeyByHash(hashApiKey(secret));
          },
        },
      });
      const admin = generateApiKey();
      await store.createApiKey({
        id: randomUUID(),
        organizationId: organization.id,
        name: "admin",
        keyHash: admin.keyHash,
        scopes: ["admin"],
      });
      const reader = generateApiKey();
      await store.createApiKey({
        id: randomUUID(),
        organizationId: organization.id,
        name: "reader",
        keyHash: reader.keyHash,
        scopes: ["read"],
      });
      const scope = `/api/v1/organizations/${organization.id}/workspaces/${workspace.id}/projects/${project.id}`;
      const text = "@fact ledger | stores | events";

      const rejected = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: { "idempotency-key": "journey-anon" },
        payload: {
          sessionId: session.id,
          mediaType: "text/plain",
          contentBase64: Buffer.from(text).toString("base64"),
        },
      });
      expect(rejected.statusCode).toBe(401);
      expect(rejected.json()).toEqual({ error: "unauthorized" });

      const created = await server.inject({
        method: "POST",
        url: `${scope}/ingestions`,
        headers: {
          authorization: `Bearer ${admin.secret}`,
          "idempotency-key": "journey-fact",
        },
        payload: {
          sessionId: session.id,
          mediaType: "text/plain",
          contentBase64: Buffer.from(text).toString("base64"),
        },
      });
      expect(created.statusCode).toBe(201);
      const ingested = created.json<{ sha256: string }>();

      await extractPending(knowledge, objects, 10);

      const found = await server.inject({
        method: "GET",
        url: `${scope}/knowledge/search?q=ledger`,
        headers: { authorization: `Bearer ${reader.secret}` },
      });
      expect(found.statusCode).toBe(200);
      const body = found.json<{
        items: { citation: { sha256: string } }[];
      }>();
      expect(body.items.map((item) => item.citation.sha256)).toContain(
        ingested.sha256,
      );
      await server.close();
    });
  });
}
