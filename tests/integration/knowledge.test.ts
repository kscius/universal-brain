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
  describe.skipIf(!required)("knowledge integration", () => {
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

  describe("knowledge integration", () => {
    it("cites projections, keeps conflicts, and isolates confirm", async () => {
      objectRoot = await mkdtemp(path.join(os.tmpdir(), "ub-m3-"));
      const objects = createFilesystemObjectStore(objectRoot);
      await migrate(pool, migrationsDir);
      const organization = await store.createOrganization({
        id: randomUUID(),
        name: "M3 org",
      });
      const workspace = await store.createWorkspace({
        id: randomUUID(),
        organizationId: organization.id,
        name: "M3 workspace",
      });
      if (!workspace) throw new Error("workspace_missing");
      const project = await store.createProject({
        id: randomUUID(),
        organizationId: organization.id,
        workspaceId: workspace.id,
        name: "M3 project",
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
        externalId: "m3-session",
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

      const first = await ingest(
        server,
        scope,
        session.id,
        admin.secret,
        "fact-events",
        "text/plain",
        "@fact ledger | stores | events",
      );
      const second = await ingest(
        server,
        scope,
        session.id,
        admin.secret,
        "fact-files",
        "text/plain",
        "@fact ledger | stores | files",
      );
      const binary = await ingest(
        server,
        scope,
        session.id,
        admin.secret,
        "binary-1",
        "application/octet-stream",
        "not-text",
      );

      const before = await pool.query<{ status: string }>(
        "SELECT status FROM outbox_events WHERE ingestion_id = $1",
        [first.id],
      );
      await extractPending(knowledge, objects, 10);
      await extractPending(knowledge, objects, 10);
      const after = await pool.query<{ status: string }>(
        "SELECT status FROM outbox_events WHERE ingestion_id = $1",
        [first.id],
      );
      expect(after.rows[0]?.status).toBe(before.rows[0]?.status);

      const binaryRun = await pool.query<{
        status: string;
        record_count: number;
      }>(
        `SELECT status, record_count FROM extraction_runs WHERE ingestion_id = $1`,
        [binary.id],
      );
      expect(binaryRun.rows[0]).toMatchObject({
        status: "extracted",
        record_count: 0,
      });

      const counted = await pool.query<{ count: string }>(
        "SELECT count(*) FROM knowledge_records WHERE project_id = $1",
        [project.id],
      );
      expect(counted.rows[0]?.count).toBe("2");

      const found = await server.inject({
        method: "GET",
        url: `${scope}/knowledge/search?q=ledger`,
        headers: { authorization: `Bearer ${reader.secret}` },
      });
      expect(found.statusCode).toBe(200);
      const body = found.json<{
        items: {
          id: string;
          objectText: string | null;
          conflictWith: string | null;
          citation: { sha256: string; sourceObjectId: string; eventId: string };
        }[];
      }>();
      expect(body.items).toHaveLength(2);
      expect(body.items.map((item) => item.citation.sha256).sort()).toEqual(
        [first.sha256, second.sha256].sort(),
      );
      const conflicted = body.items.find((item) => item.conflictWith);
      expect(conflicted?.objectText).toBe("files");
      expect(conflicted?.citation.eventId).toBe(second.eventId);

      const denied = await server.inject({
        method: "POST",
        url: `${scope}/knowledge/${conflicted?.id}/confirm`,
        headers: { authorization: `Bearer ${reader.secret}` },
      });
      expect(denied.statusCode).toBe(403);

      const confirmed = await server.inject({
        method: "POST",
        url: `${scope}/knowledge/${conflicted?.id}/confirm`,
        headers: { authorization: `Bearer ${admin.secret}` },
      });
      expect(confirmed.statusCode).toBe(200);
      expect(confirmed.json()).toMatchObject({
        epistemicStatus: "user_confirmed",
      });
      const older = body.items.find((item) => item.id !== conflicted?.id);
      const superseded = await server.inject({
        method: "GET",
        url: `${scope}/knowledge/${older?.id}`,
        headers: { authorization: `Bearer ${admin.secret}` },
      });
      expect(superseded.statusCode).toBe(200);
      expect(superseded.json()).toMatchObject({
        supersededBy: conflicted?.id,
      });

      const otherOrg = await store.createOrganization({
        id: randomUUID(),
        name: "Other M3",
      });
      const otherWorkspace = await store.createWorkspace({
        id: randomUUID(),
        organizationId: otherOrg.id,
        name: "Other workspace",
      });
      if (!otherWorkspace) throw new Error("other_workspace_missing");
      const otherProject = await store.createProject({
        id: randomUUID(),
        organizationId: otherOrg.id,
        workspaceId: otherWorkspace.id,
        name: "Other project",
      });
      if (!otherProject) throw new Error("other_project_missing");
      const otherAgent = await store.createAgent({
        id: randomUUID(),
        organizationId: otherOrg.id,
        workspaceId: otherWorkspace.id,
        projectId: otherProject.id,
        name: "custom",
        provider: "custom",
      });
      if (!otherAgent) throw new Error("other_agent_missing");
      const otherSession = await store.createSession({
        id: randomUUID(),
        organizationId: otherOrg.id,
        workspaceId: otherWorkspace.id,
        projectId: otherProject.id,
        agentId: otherAgent.id,
        externalId: null,
      });
      if (!otherSession) throw new Error("other_session_missing");
      const otherKey = generateApiKey();
      await store.createApiKey({
        id: randomUUID(),
        organizationId: otherOrg.id,
        name: "other-admin",
        keyHash: otherKey.keyHash,
        scopes: ["admin"],
      });
      const otherScope = `/api/v1/organizations/${otherOrg.id}/workspaces/${otherWorkspace.id}/projects/${otherProject.id}`;
      await ingest(
        server,
        otherScope,
        otherSession.id,
        otherKey.secret,
        "other-fact",
        "text/plain",
        "@episode private note",
      );
      await extractPending(knowledge, objects, 10);
      const foreign = await knowledge.listKnowledge({
        organizationId: otherOrg.id,
        workspaceId: otherWorkspace.id,
        projectId: otherProject.id,
        layer: "episodic",
        limit: 5,
        cursor: null,
      });
      const foreignId = foreign?.items[0]?.id;
      expect(foreignId).toEqual(expect.any(String));
      const hidden = await server.inject({
        method: "GET",
        url: `${scope}/knowledge/${foreignId}`,
        headers: { authorization: `Bearer ${admin.secret}` },
      });
      expect(hidden.statusCode).toBe(404);
      await server.close();
    });
  });
}

async function ingest(
  server: ReturnType<typeof buildApp>,
  scope: string,
  sessionId: string,
  secret: string,
  key: string,
  mediaType: string,
  text: string,
): Promise<{ id: string; sha256: string; eventId: string }> {
  const response = await server.inject({
    method: "POST",
    url: `${scope}/ingestions`,
    headers: {
      authorization: `Bearer ${secret}`,
      "idempotency-key": key,
    },
    payload: {
      sessionId,
      mediaType,
      contentBase64: Buffer.from(text).toString("base64"),
    },
  });
  expect(response.statusCode).toBe(201);
  return response.json();
}
