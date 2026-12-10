import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { IndexerStore, Principal } from "@universal-brain/domain";
import { buildApp } from "./app.js";
import type { IngestionRuntime } from "./catalog-routes.js";

const org = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const workspace = "33333333-3333-4333-8333-333333333333";
const project = "44444444-4444-4444-8444-444444444444";
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("indexer routes", () => {
  it("rejects a read key and another organization", async () => {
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
      indexer: idleIndexer(),
      scanRoots: ["/srv/work"],
      access: {
        authenticate: async (authorization) => principal(authorization),
      },
    });
    const url = `/api/v1/organizations/${org}/workspaces/${workspace}/projects/${project}/roots`;
    const denied = await app.inject({
      method: "POST",
      url,
      headers: { authorization: "Bearer read" },
      payload: { path: "/srv/work/app" },
    });
    expect(denied.statusCode).toBe(403);
    const foreign = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${other}/workspaces/${workspace}/projects/${project}/roots`,
      headers: { authorization: "Bearer admin" },
      payload: { path: "/srv/work/app" },
    });
    expect(foreign.statusCode).toBe(404);
    await app.close();
  });

  it("rejects a directory outside the allowlist", async () => {
    const outside = await mkdtemp(path.join(os.tmpdir(), "ub-outside-"));
    const inside = await mkdtemp(path.join(os.tmpdir(), "ub-inside-"));
    roots.push(outside, inside);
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
      indexer: idleIndexer(),
      scanRoots: [inside],
      access: {
        authenticate: async (authorization) => principal(authorization),
      },
    });
    const response = await app.inject({
      method: "POST",
      url: `/api/v1/organizations/${org}/workspaces/${workspace}/projects/${project}/roots`,
      headers: { authorization: "Bearer admin" },
      payload: { path: outside },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "path_rejected" });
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

function idleIndexer(): IndexerStore {
  const unused = async (): Promise<never> => {
    throw new Error("indexer_unused");
  };
  return {
    registerRoot: unused,
    createScan: unused,
    getScanJob: unused,
    latestEntries: unused,
    saveSnapshot: unused,
    failScan: unused,
    listSnapshots: unused,
    listEntries: unused,
    diffSnapshot: unused,
  };
}
