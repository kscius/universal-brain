import { describe, expect, it } from "vitest";
import type { ReadinessReport } from "@universal-brain/database";
import type {
  KnowledgeRecord,
  KnowledgeStore,
  Principal,
} from "@universal-brain/domain";
import { buildApp } from "./app.js";
import type { IngestionRuntime } from "./catalog-routes.js";

const organizationId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const projectId = "33333333-3333-4333-8333-333333333333";
const knowledgeId = "44444444-4444-4444-8444-444444444444";
const base = `/api/v1/organizations/${organizationId}/workspaces/${workspaceId}/projects/${projectId}/knowledge`;

const ready: ReadinessReport = {
  status: "ready",
  checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
};

const record: KnowledgeRecord = {
  id: knowledgeId,
  projectId,
  layer: "episodic",
  statement: "hello",
  subject: null,
  predicate: null,
  objectText: null,
  decisionStatus: null,
  context: null,
  alternatives: null,
  rationale: null,
  epistemicStatus: "observed",
  confidence: 1,
  conflictWith: null,
  supersededBy: null,
  createdAt: "2026-12-07T00:00:00.000Z",
  citation: {
    sourceObjectId: "66666666-6666-4666-8666-666666666666",
    eventId: "77777777-7777-4777-8777-777777777777",
    sha256: "ab".repeat(32),
    extractorName: "rules",
    extractorVersion: "v1",
  },
  entities: [],
  relations: [],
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

function server(principal: Principal, knowledge: KnowledgeStore) {
  return buildApp({
    checkReady: async () => ready,
    service: {
      name: "universal-brain",
      version: "0.1.0",
      milestone: "M5",
      llmProviders: [],
    },
    ingestion: idleIngestion(),
    knowledge,
    access: { authenticate: async () => principal },
  });
}

describe("knowledge routes", () => {
  it("rejects confirm from a read key before the store is called", async () => {
    let calls = 0;
    const app = server(
      { keyId: knowledgeId, organizationId, scopes: ["read"] },
      {
        claimExtractions: async () => [],
        saveExtraction: async () => undefined,
        failExtraction: async () => undefined,
        getKnowledge: async () => null,
        listKnowledge: async () => null,
        searchKnowledge: async () => null,
        confirmKnowledge: async () => {
          calls += 1;
          return record;
        },
      },
    );
    const response = await app.inject({
      method: "POST",
      url: `${base}/${knowledgeId}/confirm`,
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "forbidden" });
    expect(calls).toBe(0);
    await app.close();
  });

  it("returns 404 when the record is outside the caller organization", async () => {
    const app = server(
      { keyId: knowledgeId, organizationId, scopes: ["admin"] },
      {
        claimExtractions: async () => [],
        saveExtraction: async () => undefined,
        failExtraction: async () => undefined,
        getKnowledge: async () => null,
        listKnowledge: async () => null,
        searchKnowledge: async () => null,
        confirmKnowledge: async () => null,
      },
    );
    const response = await app.inject({
      method: "GET",
      url: `${base}/${knowledgeId}`,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "scope_not_found" });
    await app.close();
  });

  it("returns the citation from lexical search", async () => {
    const app = server(
      { keyId: knowledgeId, organizationId, scopes: ["read"] },
      {
        claimExtractions: async () => [],
        saveExtraction: async () => undefined,
        failExtraction: async () => undefined,
        getKnowledge: async () => record,
        listKnowledge: async () => ({ items: [record], nextCursor: null }),
        searchKnowledge: async () => ({ items: [record], nextCursor: null }),
        confirmKnowledge: async () => record,
      },
    );
    const response = await app.inject({
      method: "GET",
      url: `${base}/search?q=hello`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      items: [{ citation: record.citation }],
    });
    await app.close();
  });
});
