import { describe, expect, it } from "vitest";
import type { ReadinessReport } from "@universal-brain/database";
import { buildApp } from "./app.js";
import type { IngestionRuntime } from "./catalog-routes.js";

const ready: ReadinessReport = {
  status: "ready",
  checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
};

function idleIngestion(): IngestionRuntime {
  const unused = async (): Promise<never> => {
    throw new Error("ingestion_unused");
  };
  return {
    maxBytes: 1024,
    objects: { put: unused, read: unused, remove: unused },
    store: {
      createOrganization: unused,
      createWorkspace: unused,
      createProject: unused,
      listProjects: unused,
      createAgent: unused,
      listAgents: unused,
      createSession: unused,
      listSessions: unused,
      getIngestion: unused,
      listSourceObjects: unused,
      getSourceObject: unused,
      claimOutbox: unused,
      markOutboxDispatched: unused,
      markOutboxPending: unused,
      markOutboxDead: unused,
      withWork: unused,
      createApiKey: unused,
      findActiveKeyByHash: unused,
      revokeApiKey: unused,
      appendAudit: unused,
      listAudit: unused,
      rotateApiKey: unused,
      listSessionEvents: unused,
    },
  };
}

const organizationId = "11111111-1111-4111-8111-111111111111";
const apiKey = `ub_${"a".repeat(43)}`;

function app() {
  return buildApp({
    checkReady: async () => ready,
    service: {
      name: "universal-brain",
      version: "0.1.0",
      milestone: "M5",
      llmProviders: [],
    },
    ingestion: idleIngestion(),
    access: {
      bootstrapToken: "bootstrap-token-value-0001",
      authenticate: async (header) =>
        header === `Bearer ${apiKey}`
          ? { keyId: organizationId, organizationId, scopes: ["ingest"] }
          : null,
    },
  });
}

describe("m2 route guard", () => {
  it("does not echo a rejected bootstrap field", async () => {
    const server = app();
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/bootstrap",
      headers: { authorization: "Bearer bootstrap-token-value-0001" },
      payload: {
        organizationName: "Brain",
        keyName: "admin",
        token: "super-secret-token-value",
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "validation_error" });
    expect(response.body).not.toContain("super-secret-token-value");
    await server.close();
  });

  it("requires an idempotency key before touching storage", async () => {
    const server = app();
    const response = await server.inject({
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}` },
      url: `/api/v1/organizations/${organizationId}/workspaces/22222222-2222-4222-8222-222222222222/projects/33333333-3333-4333-8333-333333333333/ingestions`,
      payload: {
        sessionId: "44444444-4444-4444-8444-444444444444",
        mediaType: "text/plain",
        contentBase64: Buffer.from("hello").toString("base64"),
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "idempotency_key_rejected" });
    await server.close();
  });

  it("returns a bootstrap key once and stores only its hash", async () => {
    const ingestion = idleIngestion();
    let storedHash = "";
    ingestion.store.createOrganization = async (input) => ({
      id: input.id,
      name: input.name,
      createdAt: "2026-12-07T00:00:00.000Z",
    });
    ingestion.store.createApiKey = async (input) => {
      storedHash = input.keyHash;
      return {
        id: input.id,
        organizationId: input.organizationId,
        name: input.name,
        scopes: input.scopes,
        createdAt: "2026-12-07T00:00:00.000Z",
        revokedAt: null,
      };
    };
    ingestion.store.appendAudit = async () => undefined;
    const server = buildApp({
      checkReady: async () => ready,
      service: {
        name: "universal-brain",
        version: "0.1.0",
        milestone: "M5",
        llmProviders: [],
      },
      ingestion,
      access: {
        bootstrapToken: "bootstrap-token-value-0001",
        authenticate: async () => null,
      },
    });
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/bootstrap",
      headers: { authorization: "Bearer bootstrap-token-value-0001" },
      payload: { organizationName: "Brain", keyName: "admin" },
    });
    expect(response.statusCode).toBe(201);
    const body = response.json<{ apiKey: string }>();
    expect(body.apiKey.startsWith("ub_")).toBe(true);
    expect(storedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(response.body).not.toContain(storedHash);
    expect(body.apiKey).not.toBe(storedHash);
    await server.close();
  });

  it("rejects a read when the key can only ingest", async () => {
    const server = app();
    const response = await server.inject({
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      url: `/api/v1/organizations/${organizationId}/workspaces/22222222-2222-4222-8222-222222222222/projects`,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "forbidden" });
    await server.close();
  });

  it("rejects a missing key and a foreign organization", async () => {
    const server = app();
    const missing = await server.inject({
      method: "GET",
      url: `/api/v1/organizations/${organizationId}/workspaces/22222222-2222-4222-8222-222222222222/projects`,
    });
    expect(missing.statusCode).toBe(401);
    const foreign = await server.inject({
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      url: "/api/v1/organizations/99999999-9999-4999-8999-999999999999/workspaces/22222222-2222-4222-8222-222222222222/projects",
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: "scope_not_found" });
    await server.close();
  });

  it("returns agents for a read key", async () => {
    const ingestion = idleIngestion();
    const workspaceId = "22222222-2222-4222-8222-222222222222";
    const projectId = "33333333-3333-4333-8333-333333333333";
    const agentId = "44444444-4444-4444-8444-444444444444";
    ingestion.store.listAgents = async () => ({
      items: [
        {
          id: agentId,
          projectId,
          name: "cursor",
          provider: "cursor",
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
    const server = buildApp({
      checkReady: async () => ready,
      service: {
        name: "universal-brain",
        version: "0.1.0",
        milestone: "M5",
        llmProviders: [],
      },
      ingestion,
      access: {
        authenticate: async (header) =>
          header === `Bearer ${apiKey}`
            ? { keyId: organizationId, organizationId, scopes: ["read"] }
            : null,
      },
    });
    const response = await server.inject({
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      url: `/api/v1/organizations/${organizationId}/workspaces/${workspaceId}/projects/${projectId}/agents`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [
        {
          id: agentId,
          projectId,
          name: "cursor",
          provider: "cursor",
          createdAt: "2026-12-10T00:00:00.000Z",
        },
      ],
      nextCursor: null,
    });
    await server.close();
  });
});

describe("source object content", () => {
  const sourceId = "55555555-5555-4555-8555-555555555555";
  const workspaceId = "22222222-2222-4222-8222-222222222222";
  const projectId = "33333333-3333-4333-8333-333333333333";
  const contentUrl = `/api/v1/organizations/${organizationId}/workspaces/${workspaceId}/projects/${projectId}/source-objects/${sourceId}/content`;

  function contentApp(options: {
    readonly audit: () => Promise<void>;
    readonly read: () => Promise<Uint8Array>;
  }) {
    const ingestion = idleIngestion();
    return buildApp({
      checkReady: async () => ready,
      service: {
        name: "universal-brain",
        version: "0.1.0",
        milestone: "M5",
        llmProviders: [],
      },
      ingestion: {
        ...ingestion,
        objects: {
          ...ingestion.objects,
          read: options.read,
        },
        store: {
          ...ingestion.store,
          getSourceObject: async () => ({
            id: sourceId,
            projectId,
            sha256: "a".repeat(64),
            sizeBytes: 4,
            mediaType: "text/plain",
            filename: null,
            createdAt: "2026-12-10T00:00:00.000Z",
          }),
          appendAudit: options.audit,
        },
      },
      access: {
        authenticate: async (header) =>
          header === `Bearer ${apiKey}`
            ? { keyId: organizationId, organizationId, scopes: ["read"] }
            : null,
      },
    });
  }

  it("audits the read before loading object bytes", async () => {
    const audits: string[] = [];
    let reads = 0;
    const server = contentApp({
      audit: async () => {
        audits.push("source.read");
      },
      read: async () => {
        reads += 1;
        return new TextEncoder().encode("body");
      },
    });
    const response = await server.inject({
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      url: contentUrl,
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("body");
    expect(audits).toEqual(["source.read"]);
    expect(reads).toBe(1);
    await server.close();
  });

  it("does not load object bytes when the audit insert fails", async () => {
    let reads = 0;
    const server = contentApp({
      audit: async () => {
        throw new Error("audit_down");
      },
      read: async () => {
        reads += 1;
        return new TextEncoder().encode("secret-bytes");
      },
    });
    const response = await server.inject({
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      url: contentUrl,
    });
    expect(response.statusCode).toBeGreaterThanOrEqual(500);
    expect(response.body).not.toContain("secret-bytes");
    expect(reads).toBe(0);
    await server.close();
  });
});
