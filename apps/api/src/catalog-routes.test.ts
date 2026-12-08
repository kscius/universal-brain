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
    },
  };
}

function app() {
  return buildApp({
    checkReady: async () => ready,
    service: {
      name: "universal-brain",
      version: "0.1.0",
      milestone: "M1",
      llmProviders: [],
    },
    ingestion: idleIngestion(),
  });
}

describe("m1 routes", () => {
  it("does not echo a rejected extra field", async () => {
    const server = app();
    const response = await server.inject({
      method: "POST",
      url: "/api/v1/organizations",
      payload: { name: "Brain", token: "super-secret-token-value" },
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
      url: "/api/v1/organizations/11111111-1111-4111-8111-111111111111/workspaces/22222222-2222-4222-8222-222222222222/projects/33333333-3333-4333-8333-333333333333/ingestions",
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
});
