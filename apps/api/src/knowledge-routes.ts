import type { FastifyInstance } from "fastify";
import {
  parseCursor,
  parseKnowledgeLayer,
  parseLimit,
  parseSearchText,
  parseUuid,
  type KnowledgeStore,
  type ScopeIds,
} from "@universal-brain/domain";

interface ProjectParams {
  organizationId: string;
  workspaceId: string;
  projectId: string;
}

interface KnowledgeParams extends ProjectParams {
  knowledgeId: string;
}

interface ListQuery {
  limit?: string;
  cursor?: string;
  layer?: string;
}

interface SearchQuery extends ListQuery {
  q?: string;
}

export function registerKnowledgeRoutes(
  app: FastifyInstance,
  knowledge: KnowledgeStore,
): void {
  const pageQuery = {
    type: "object",
    additionalProperties: false,
    properties: {
      limit: { type: "string" },
      cursor: { type: "string" },
      layer: { type: "string" },
    },
  } as const;

  app.get<{ Params: ProjectParams; Querystring: SearchQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/knowledge/search",
    {
      schema: {
        querystring: {
          ...pageQuery,
          properties: { ...pageQuery.properties, q: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const found = await knowledge.searchKnowledge({
        ...scope(request.params),
        text: parseSearchText(request.query.q),
        layer: parseKnowledgeLayer(request.query.layer),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.get<{ Params: ProjectParams; Querystring: ListQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/knowledge",
    { schema: { querystring: pageQuery } },
    async (request, reply) => {
      const found = await knowledge.listKnowledge({
        ...scope(request.params),
        layer: parseKnowledgeLayer(request.query.layer),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.get<{ Params: KnowledgeParams }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/knowledge/:knowledgeId",
    async (request, reply) => {
      const found = await knowledge.getKnowledge(
        scope(request.params),
        parseUuid(request.params.knowledgeId),
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.post<{ Params: KnowledgeParams }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/knowledge/:knowledgeId/confirm",
    async (request, reply) => {
      const found = await knowledge.confirmKnowledge(
        scope(request.params),
        parseUuid(request.params.knowledgeId),
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );
}

function scope(params: ProjectParams): ScopeIds {
  return {
    organizationId: parseUuid(params.organizationId),
    workspaceId: parseUuid(params.workspaceId),
    projectId: parseUuid(params.projectId),
  };
}
