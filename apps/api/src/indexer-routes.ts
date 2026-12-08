import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import os from "node:os";
import type { FastifyInstance } from "fastify";
import {
  authorizeRoot,
  DomainError,
  parseCursor,
  parseLimit,
  parsePathCursor,
  parseUuid,
  type IndexerStore,
  type ScopeIds,
} from "@universal-brain/domain";

interface ProjectParams {
  organizationId: string;
  workspaceId: string;
  projectId: string;
}

interface RootParams extends ProjectParams {
  rootId: string;
}

interface SnapshotParams extends ProjectParams {
  snapshotId: string;
}

interface PageQuery {
  limit?: string;
  cursor?: string;
}

export function registerIndexerRoutes(
  app: FastifyInstance,
  indexer: IndexerStore,
  scanRoots: readonly string[],
): void {
  app.post<{ Params: ProjectParams; Body: { path: string } }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/roots",
    {
      schema: {
        body: {
          type: "object",
          required: ["path"],
          additionalProperties: false,
          properties: {
            path: { type: "string", minLength: 1, maxLength: 1024 },
          },
        },
      },
    },
    async (request, reply) => {
      const rootPath = await authorizedPath(request.body.path, scanRoots);
      const root = await indexer.registerRoot({
        id: randomUUID(),
        scope: scope(request.params),
        rootPath,
      });
      if (!root) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send(root);
    },
  );

  app.post<{ Params: RootParams }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/roots/:rootId/scans",
    async (request, reply) => {
      const created = await indexer.createScan({
        scanRunId: randomUUID(),
        outboxId: randomUUID(),
        scope: scope(request.params),
        rootId: parseUuid(request.params.rootId),
      });
      if (!created) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(202).send(created);
    },
  );

  app.get<{ Params: ProjectParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/snapshots",
    async (request, reply) => {
      const found = await indexer.listSnapshots({
        ...scope(request.params),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.get<{ Params: SnapshotParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/snapshots/:snapshotId/entries",
    async (request, reply) => {
      const found = await indexer.listEntries({
        scope: scope(request.params),
        snapshotId: parseUuid(request.params.snapshotId),
        limit: parseLimit(request.query.limit),
        afterPath: parsePathCursor(request.query.cursor),
      });
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.get<{ Params: SnapshotParams }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/snapshots/:snapshotId/diff",
    async (request, reply) => {
      const found = await indexer.diffSnapshot(
        scope(request.params),
        parseUuid(request.params.snapshotId),
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );
}

async function authorizedPath(
  requested: string,
  scanRoots: readonly string[],
): Promise<string> {
  if (scanRoots.length === 0) throw new DomainError("scan_unconfigured");
  try {
    const homeRealPath = await realpath(os.homedir());
    const allowRealPaths: string[] = [];
    for (const root of scanRoots) {
      allowRealPaths.push(await realpath(root));
    }
    const requestedRealPath = await realpath(requested);
    authorizeRoot({ allowRealPaths, requestedRealPath, homeRealPath });
    return requestedRealPath;
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError("path_rejected");
  }
}

function scope(params: ProjectParams): ScopeIds {
  return {
    organizationId: parseUuid(params.organizationId),
    workspaceId: parseUuid(params.workspaceId),
    projectId: parseUuid(params.projectId),
  };
}
