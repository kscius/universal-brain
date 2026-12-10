import { describe, expect, it } from "vitest";
import type { Principal } from "@universal-brain/domain";
import { buildApp } from "./app.js";
import type { IngestionRuntime } from "./catalog-routes.js";

const org = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const keyId = "33333333-3333-4333-8333-333333333333";
const replacementId = "44444444-4444-4444-8444-444444444444";

describe("audit and rotate routes", () => {
  it("rejects read and ingest keys on GET audit and POST rotate", async () => {
    const ingestion = idleIngestion();
    const app = server(ingestion);
    for (const authorization of ["Bearer read", "Bearer ingest"]) {
      const listed = await app.inject({
        method: "GET",
        url: `/api/v1/organizations/${org}/audit`,
        headers: { authorization },
      });
      expect(listed.statusCode).toBe(403);
      const rotated = await app.inject({
        method: "POST",
        url: `/api/v1/organizations/${org}/keys/${keyId}/rotate`,
        headers: { authorization },
      });
      expect(rotated.statusCode).toBe(403);
    }
    expect(ingestion.calls.rotate).toBe(0);
    expect(ingestion.calls.audit).toBe(0);
    await app.close();
  });

  it("returns 404 for another organization", async () => {
    const ingestion = idleIngestion();
    const app = server(ingestion);
    const listed = await app.inject({
      method: "GET",
      url: `/api/v1/organizations/${other}/audit`,
      headers: { authorization: "Bearer admin" },
    });
    expect(listed.statusCode).toBe(404);
    const rotated = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${other}/keys/${keyId}/rotate`,
      headers: { authorization: "Bearer admin" },
    });
    expect(rotated.statusCode).toBe(404);
    expect(ingestion.calls.rotate).toBe(0);
    await app.close();
  });

  it("rotates with an admin key and returns the secret once", async () => {
    const ingestion = idleIngestion();
    ingestion.store.rotateApiKey = async (input) => {
      ingestion.calls.rotate += 1;
      ingestion.calls.rotateInput = input;
      return {
        id: replacementId,
        name: "admin",
        scopes: ["admin"],
      };
    };
    const app = server(ingestion);
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${org}/keys/${keyId}/rotate`,
      headers: { authorization: "Bearer admin" },
    });
    expect(response.statusCode).toBe(201);
    expect(ingestion.calls.rotate).toBe(1);
    expect(ingestion.calls.rotateInput?.keyId).toBe(keyId);
    expect(ingestion.calls.rotateInput?.organizationId).toBe(org);
    expect(ingestion.calls.rotateInput?.replacementHash).toMatch(
      /^[0-9a-f]{64}$/,
    );
    const body = response.json<{
      id: string;
      name: string;
      scopes: string[];
      apiKey: string;
    }>();
    expect(body).toEqual({
      id: replacementId,
      name: "admin",
      scopes: ["admin"],
      apiKey: body.apiKey,
    });
    expect(body.apiKey.startsWith("ub_")).toBe(true);
    expect(response.body).not.toContain(
      ingestion.calls.rotateInput?.replacementHash,
    );
    expect(ingestion.calls.audit).toBe(0);
    await app.close();
  });

  it("returns 404 for a missing rotate and does not append audit", async () => {
    const ingestion = idleIngestion();
    ingestion.store.rotateApiKey = async () => {
      ingestion.calls.rotate += 1;
      return null;
    };
    const app = server(ingestion);
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${org}/keys/${keyId}/rotate`,
      headers: { authorization: "Bearer admin" },
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "scope_not_found" });
    expect(ingestion.calls.rotate).toBe(1);
    expect(ingestion.calls.audit).toBe(0);
    await app.close();
  });
});

function server(ingestion: IngestionRuntime & { calls: Calls }) {
  return buildApp({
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
    ingestion,
    access: {
      authenticate: async (authorization) => principal(authorization),
    },
  });
}

function principal(authorization: string | undefined): Principal | null {
  if (authorization === "Bearer admin") {
    return { keyId: "k", organizationId: org, scopes: ["admin"] };
  }
  if (authorization === "Bearer read") {
    return { keyId: "k", organizationId: org, scopes: ["read"] };
  }
  if (authorization === "Bearer ingest") {
    return { keyId: "k", organizationId: org, scopes: ["ingest"] };
  }
  return null;
}

interface Calls {
  rotate: number;
  audit: number;
  rotateInput: {
    organizationId: string;
    keyId: string;
    replacementId: string;
    replacementHash: string;
    actorKeyId: string;
    auditId: string;
  } | null;
}

function idleIngestion(): IngestionRuntime & { calls: Calls } {
  const unused = async (): Promise<never> => {
    throw new Error("ingestion_unused");
  };
  const calls: Calls = { rotate: 0, audit: 0, rotateInput: null };
  return {
    calls,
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
      appendAudit: async () => {
        calls.audit += 1;
      },
      listAudit: unused,
      rotateApiKey: async (input) => {
        calls.rotate += 1;
        calls.rotateInput = input;
        return null;
      },
      listSessionEvents: unused,
    },
  };
}
