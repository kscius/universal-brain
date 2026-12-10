import { describe, expect, it } from "vitest";
import type { Principal } from "@universal-brain/domain";
import { buildApp } from "./app.js";
import type { IngestionRuntime } from "./catalog-routes.js";

const org = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

describe("export routes", () => {
  it("requires an admin key for this organization and returns only the receipt", async () => {
    let calls = 0;
    const app = buildApp({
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
      ingestion: idleIngestion(),
      exporter: {
        exportOrganization: async () => {
          calls += 1;
          return {
            exportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            tables: 17,
            objectCount: 1,
          };
        },
      },
      access: {
        authenticate: async (authorization) => principal(authorization),
      },
    });

    const denied = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${org}/exports`,
      headers: { authorization: "Bearer read" },
    });
    expect(denied.statusCode).toBe(403);
    expect(calls).toBe(0);

    const foreign = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${other}/exports`,
      headers: { authorization: "Bearer admin" },
    });
    expect(foreign.statusCode).toBe(404);
    expect(calls).toBe(0);

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${org}/exports`,
      headers: { authorization: "Bearer admin" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual({
      exportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      tables: 17,
      objectCount: 1,
    });
    const body = JSON.stringify(created.json());
    expect(body).not.toContain("key_hash");
    expect(body).not.toContain("postgres://");
    await app.close();
  });
});

function principal(authorization: string | undefined): Principal | null {
  if (authorization === "Bearer admin") {
    return { keyId: "k", organizationId: org, scopes: ["admin"] };
  }
  if (authorization === "Bearer read") {
    return { keyId: "k", organizationId: org, scopes: ["read"] };
  }
  return null;
}

function idleIngestion(): IngestionRuntime {
  const unused = async (): Promise<never> => {
    throw new Error("ingestion_unused");
  };
  return {
    maxBytes: 1024,
    objects: {
      put: async () => ({ sha256: "a".repeat(64), size: 1, created: true }),
      read: async () => new Uint8Array(),
      remove: async () => undefined,
    },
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
      appendAudit: async () => undefined,
      listAudit: unused,
      rotateApiKey: unused,
      listSessionEvents: unused,
    },
  };
}
