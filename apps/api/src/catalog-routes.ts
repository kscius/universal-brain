import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import {
  parseCursor,
  parseExternalId,
  parseLimit,
  parseName,
  parseProvider,
  parseUuid,
  type CanonicalStore,
  type ObjectStore,
  type ScopeIds,
} from "@universal-brain/domain";
import {
  ingestAuthorizedSource,
  type IngestResult,
} from "@universal-brain/ingestion-engine";

export interface IngestionRuntime {
  readonly maxBytes: number;
  readonly objects: ObjectStore;
  readonly store: CanonicalStore;
}

const DOMAIN_STATUS: Record<string, number> = {
  uuid_rejected: 400,
  name_rejected: 400,
  provider_rejected: 400,
  external_id_rejected: 400,
  idempotency_key_rejected: 400,
  media_type_rejected: 400,
  filename_rejected: 400,
  limit_rejected: 400,
  cursor_rejected: 400,
  layer_rejected: 400,
  search_rejected: 400,
  scope_rejected: 400,
  jsonl_rejected: 400,
  jsonl_empty: 400,
  content_invalid: 400,
  content_empty: 400,
  sha256_rejected: 400,
  content_too_large: 413,
  jsonl_too_large: 413,
  secret_rejected: 422,
  path_rejected: 400,
  scan_unconfigured: 503,
  root_exists: 409,
  scan_limit_exceeded: 413,
  outbox_payload_rejected: 400,
  scope_not_found: 404,
  object_missing: 404,
  idempotency_conflict: 409,
  object_integrity_failed: 500,
};

export function statusForDomainCode(code: string): number | undefined {
  return DOMAIN_STATUS[code];
}

interface NameBody {
  name: string;
}

interface AgentBody {
  name: string;
  provider: string;
}

interface SessionBody {
  agentId: string;
  externalId?: string;
}

interface IngestBody {
  sessionId: string;
  mediaType: string;
  filename?: string;
  contentBase64: string;
}

interface PageQuery {
  limit?: string;
  cursor?: string;
}

interface OrgParams {
  organizationId: string;
}

interface WorkspaceParams extends OrgParams {
  workspaceId: string;
}

interface ProjectParams extends WorkspaceParams {
  projectId: string;
}

export function registerM1Routes(
  app: FastifyInstance,
  ingestion: IngestionRuntime,
): void {
  const nameBody = {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: { name: { type: "string", minLength: 1, maxLength: 200 } },
  } as const;
  const pageQuery = {
    type: "object",
    additionalProperties: false,
    properties: {
      limit: { type: "string" },
      cursor: { type: "string" },
    },
  } as const;

  app.post<{ Params: OrgParams; Body: NameBody }>(
    "/api/v1/organizations/:organizationId/workspaces",
    { schema: { body: nameBody } },
    async (request, reply) => {
      const created = await ingestion.store.createWorkspace({
        id: randomUUID(),
        organizationId: parseUuid(request.params.organizationId),
        name: parseName(request.body.name),
      });
      if (!created) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send(created);
    },
  );

  app.post<{ Params: WorkspaceParams; Body: NameBody }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects",
    { schema: { body: nameBody } },
    async (request, reply) => {
      const created = await ingestion.store.createProject({
        id: randomUUID(),
        organizationId: parseUuid(request.params.organizationId),
        workspaceId: parseUuid(request.params.workspaceId),
        name: parseName(request.body.name),
      });
      if (!created) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send(created);
    },
  );

  app.get<{ Params: WorkspaceParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects",
    { schema: { querystring: pageQuery } },
    async (request, reply) => {
      const listed = await ingestion.store.listProjects({
        organizationId: parseUuid(request.params.organizationId),
        workspaceId: parseUuid(request.params.workspaceId),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!listed) return reply.code(404).send({ error: "scope_not_found" });
      return listed;
    },
  );

  app.post<{ Params: ProjectParams; Body: AgentBody }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/agents",
    {
      schema: {
        body: {
          type: "object",
          required: ["name", "provider"],
          additionalProperties: false,
          properties: {
            name: { type: "string", minLength: 1, maxLength: 200 },
            provider: { type: "string", minLength: 1, maxLength: 64 },
          },
        },
      },
    },
    async (request, reply) => {
      const created = await ingestion.store.createAgent({
        id: randomUUID(),
        organizationId: parseUuid(request.params.organizationId),
        workspaceId: parseUuid(request.params.workspaceId),
        projectId: parseUuid(request.params.projectId),
        name: parseName(request.body.name),
        provider: parseProvider(request.body.provider),
      });
      if (!created) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send(created);
    },
  );

  app.get<{ Params: ProjectParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/agents",
    { schema: { querystring: pageQuery } },
    async (request, reply) => {
      const listed = await ingestion.store.listAgents({
        ...projectScope(request.params),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!listed) return reply.code(404).send({ error: "scope_not_found" });
      return listed;
    },
  );

  app.post<{ Params: ProjectParams; Body: SessionBody }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/sessions",
    {
      schema: {
        body: {
          type: "object",
          required: ["agentId"],
          additionalProperties: false,
          properties: {
            agentId: { type: "string" },
            externalId: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const created = await ingestion.store.createSession({
        id: randomUUID(),
        organizationId: parseUuid(request.params.organizationId),
        workspaceId: parseUuid(request.params.workspaceId),
        projectId: parseUuid(request.params.projectId),
        agentId: parseUuid(request.body.agentId),
        externalId: parseExternalId(request.body.externalId),
      });
      if (!created) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send(created);
    },
  );

  app.get<{ Params: ProjectParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/sessions",
    { schema: { querystring: pageQuery } },
    async (request, reply) => {
      const scope = projectScope(request.params);
      const listed = await ingestion.store.listSessions({
        ...scope,
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!listed) return reply.code(404).send({ error: "scope_not_found" });
      return listed;
    },
  );

  app.post<{ Params: ProjectParams; Body: IngestBody }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/ingestions",
    {
      schema: {
        body: {
          type: "object",
          required: ["sessionId", "mediaType", "contentBase64"],
          additionalProperties: false,
          properties: {
            sessionId: { type: "string" },
            mediaType: { type: "string" },
            filename: { type: "string" },
            contentBase64: { type: "string", maxLength: 12_000_000 },
          },
        },
      },
    },
    async (request, reply) => {
      const header = request.headers["idempotency-key"];
      if (typeof header !== "string") {
        return reply.code(400).send({ error: "idempotency_key_rejected" });
      }
      const scope = projectScope(request.params);
      const result = await ingestAuthorizedSource(
        ingestion.objects,
        ingestion.store,
        {
          ...scope,
          sessionId: request.body.sessionId,
          idempotencyKey: header,
          mediaType: request.body.mediaType,
          filename: request.body.filename ?? null,
          contentBase64: request.body.contentBase64,
          maxBytes: ingestion.maxBytes,
        },
      );
      return sendIngestion(reply, result);
    },
  );

  app.get<{ Params: ProjectParams & { ingestionId: string } }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/ingestions/:ingestionId",
    async (request, reply) => {
      const found = await ingestion.store.getIngestion(
        projectScope(request.params),
        request.params.ingestionId,
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return {
        id: found.id,
        projectId: found.projectId,
        status: found.status,
        sourceObjectId: found.sourceObjectId,
        sha256: found.sha256,
        eventId: found.eventId,
        outboxStatus: found.outboxStatus,
        attempts: found.attempts,
      };
    },
  );

  app.get<{ Params: ProjectParams; Querystring: PageQuery }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/source-objects",
    { schema: { querystring: pageQuery } },
    async (request, reply) => {
      const listed = await ingestion.store.listSourceObjects({
        ...projectScope(request.params),
        limit: parseLimit(request.query.limit),
        cursor: parseCursor(request.query.cursor),
      });
      if (!listed) return reply.code(404).send({ error: "scope_not_found" });
      return listed;
    },
  );

  app.get<{ Params: ProjectParams & { sourceObjectId: string } }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/source-objects/:sourceObjectId",
    async (request, reply) => {
      const found = await ingestion.store.getSourceObject(
        projectScope(request.params),
        request.params.sourceObjectId,
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      return found;
    },
  );

  app.get<{ Params: ProjectParams & { sourceObjectId: string } }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/source-objects/:sourceObjectId/content",
    async (request, reply) => {
      const found = await ingestion.store.getSourceObject(
        projectScope(request.params),
        request.params.sourceObjectId,
      );
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: "unauthorized" });
      await ingestion.store.appendAudit({
        id: randomUUID(),
        organizationId: principal.organizationId,
        actorKeyId: principal.keyId,
        action: "source.read",
        targetId: found.id,
      });
      const bytes = await ingestion.objects.read(found.sha256);
      return reply
        .header("content-type", found.mediaType)
        .header("x-content-sha256", found.sha256)
        .header("x-content-type-options", "nosniff")
        .header("content-security-policy", "default-src 'none'")
        .header("cache-control", "no-store")
        .send(Buffer.from(bytes));
    },
  );
}

function projectScope(params: ProjectParams): ScopeIds {
  return {
    organizationId: parseUuid(params.organizationId),
    workspaceId: parseUuid(params.workspaceId),
    projectId: parseUuid(params.projectId),
  };
}

function sendIngestion(
  reply: { code: (status: number) => { send: (body: unknown) => unknown } },
  result: IngestResult,
): unknown {
  if (result.status === "rejected") {
    return reply.code(422).send({ error: result.error });
  }
  return reply.code(result.replayed ? 200 : 201).send({
    id: result.ingestionId,
    status: result.status,
    replayed: result.replayed,
    sourceObjectId: result.sourceObjectId,
    sha256: result.sha256,
    eventId: result.eventId,
    outboxStatus: result.outboxStatus,
  });
}
