import { describe, expect, it } from "vitest";
import type { ReadinessReport } from "@universal-brain/database";
import type { IngestionRuntime } from "./catalog-routes.js";
import { buildApp } from "./app.js";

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

const service = {
  name: "universal-brain" as const,
  version: "0.1.0",
  milestone: "M5" as const,
  llmProviders: [
    {
      id: "anthropic" as const,
      product: "Claude / Claude Code",
      configured: false,
    },
    { id: "openai" as const, product: "OpenAI", configured: true },
    { id: "cursor" as const, product: "Cursor", configured: false },
  ],
};

const ready: ReadinessReport = {
  status: "ready",
  checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
};

describe("api routes", () => {
  it("reports live without contacting dependencies", async () => {
    const app = buildApp({
      checkReady: () => {
        throw new Error("postgres://user:secret-token@db/app");
      },
      service,
      ingestion: idleIngestion(),
    });
    const response = await app.inject({ method: "GET", url: "/health/live" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "live" });
    await app.close();
  });

  it("returns 200 when dependencies are ready", async () => {
    const app = buildApp({
      checkReady: async () => ready,
      service,
      ingestion: idleIngestion(),
    });
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(ready);
    await app.close();
  });

  it("returns 503 without driver details when a dependency fails", async () => {
    const app = buildApp({
      checkReady: async () => ({
        status: "not_ready",
        checks: { postgres: "fail", pgvector: "fail", redis: "ok" },
      }),
      service,
      ingestion: idleIngestion(),
    });
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain("secret");
    expect(response.json()).toEqual({
      status: "not_ready",
      checks: { postgres: "fail", pgvector: "fail", redis: "ok" },
    });
    await app.close();
  });

  it("hides thrown dependency errors from the client", async () => {
    const app = buildApp({
      checkReady: async () => {
        throw new Error("password authentication failed for secret-token");
      },
      service,
      ingestion: idleIngestion(),
    });
    const response = await app.inject({ method: "GET", url: "/health/ready" });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "internal_error" });
    expect(response.body).not.toContain("secret-token");
    await app.close();
  });

  it("publishes provider availability without credentials", async () => {
    const app = buildApp({
      checkReady: async () => ready,
      service,
      ingestion: idleIngestion(),
    });
    const response = await app.inject({ method: "GET", url: "/api/v1" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(service);
    expect(response.body).not.toMatch(/sk-|api[_-]?key/i);
    await app.close();
  });
});
