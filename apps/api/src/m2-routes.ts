import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  generateApiKey,
  parseCursor,
  parseJsonlEvents,
  parseName,
  parseScopes,
  parseUuid,
  type Principal,
} from "@universal-brain/domain";
import {
  ingestAuthorizedSource,
  type IngestResult,
} from "@universal-brain/ingestion-engine";
import type { IngestionRuntime } from "./catalog-routes.js";

const TEXT_LIMIT = 32_768;

interface KeyBody {
  name: string;
  scopes: string[];
}

interface JsonlBody {
  document: string;
}

interface OrgParams {
  organizationId: string;
}

interface ProjectParams extends OrgParams {
  workspaceId: string;
  projectId: string;
}

interface SessionParams extends ProjectParams {
  sessionId: string;
}

interface KeyParams extends OrgParams {
  keyId: string;
}

export function registerM2Routes(
  app: FastifyInstance,
  ingestion: IngestionRuntime,
): void {
  app.post<{ Params: OrgParams; Body: KeyBody }>(
    "/api/v1/organizations/:organizationId/keys",
    {
      schema: {
        body: {
          type: "object",
          required: ["name", "scopes"],
          additionalProperties: false,
          properties: {
            name: { type: "string", minLength: 1, maxLength: 200 },
            scopes: {
              type: "array",
              minItems: 1,
              maxItems: 3,
              items: { type: "string" },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const generated = generateApiKey();
      const created = await ingestion.store.createApiKey({
        id: randomUUID(),
        organizationId: principal.organizationId,
        name: parseName(request.body.name),
        keyHash: generated.keyHash,
        scopes: parseScopes(request.body.scopes),
      });
      await ingestion.store.appendAudit({
        id: randomUUID(),
        organizationId: principal.organizationId,
        actorKeyId: principal.keyId,
        action: "key.created",
        targetId: created.id,
      });
      return reply.code(201).send({
        id: created.id,
        name: created.name,
        scopes: created.scopes,
        apiKey: generated.secret,
      });
    },
  );

  app.post<{ Params: KeyParams }>(
    "/api/v1/organizations/:organizationId/keys/:keyId/revoke",
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const revoked = await ingestion.store.revokeApiKey(
        principal.organizationId,
        parseUuid(request.params.keyId),
      );
      if (!revoked) return reply.code(404).send({ error: "scope_not_found" });
      await ingestion.store.appendAudit({
        id: randomUUID(),
        organizationId: principal.organizationId,
        actorKeyId: principal.keyId,
        action: "key.revoked",
        targetId: parseUuid(request.params.keyId),
      });
      return { revoked: true };
    },
  );

  app.post<{ Params: KeyParams }>(
    "/api/v1/organizations/:organizationId/keys/:keyId/rotate",
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const generated = generateApiKey();
      const rotated = await ingestion.store.rotateApiKey({
        organizationId: principal.organizationId,
        keyId: parseUuid(request.params.keyId),
        replacementId: randomUUID(),
        replacementHash: generated.keyHash,
        actorKeyId: principal.keyId,
        auditId: randomUUID(),
      });
      if (!rotated) return reply.code(404).send({ error: "scope_not_found" });
      return reply.code(201).send({
        id: rotated.id,
        name: rotated.name,
        scopes: rotated.scopes,
        apiKey: generated.secret,
      });
    },
  );

  app.get<{ Params: OrgParams; Querystring: { cursor?: string } }>(
    "/api/v1/organizations/:organizationId/audit",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            cursor: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const listed = await ingestion.store.listAudit({
        organizationId: principal.organizationId,
        limit: 50,
        cursor: parseCursor(request.query.cursor),
      });
      return {
        items: listed.items.map((item) => ({
          id: item.id,
          actorKeyId: item.actorKeyId,
          action: item.action,
          targetId: item.targetId,
          createdAt: item.createdAt,
        })),
        nextCursor: listed.nextCursor,
      };
    },
  );

  app.get<{ Params: SessionParams }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/sessions/:sessionId/transcript",
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const found = await ingestion.store.listSessionEvents({
        organizationId: principal.organizationId,
        workspaceId: parseUuid(request.params.workspaceId),
        projectId: parseUuid(request.params.projectId),
        sessionId: parseUuid(request.params.sessionId),
      });
      if (!found) return reply.code(404).send({ error: "scope_not_found" });
      await ingestion.store.appendAudit({
        id: randomUUID(),
        organizationId: principal.organizationId,
        actorKeyId: principal.keyId,
        action: "transcript.read",
        targetId: parseUuid(request.params.sessionId),
      });
      const events = [];
      for (const event of found.events) {
        const text = await readText(
          ingestion,
          event.mediaType,
          event.sizeBytes,
          event.sha256,
        );
        events.push({
          id: event.id,
          kind: event.kind,
          position: event.position,
          sha256: event.sha256,
          mediaType: event.mediaType,
          sizeBytes: event.sizeBytes,
          filename: event.filename,
          provider: event.provider,
          agentName: event.agentName,
          externalSessionId: event.externalSessionId,
          ...(text === undefined ? {} : { text }),
        });
      }
      return {
        sessionId: request.params.sessionId,
        truncated: found.truncated,
        events,
      };
    },
  );

  app.post<{ Params: ProjectParams; Body: JsonlBody }>(
    "/api/v1/organizations/:organizationId/workspaces/:workspaceId/projects/:projectId/imports/jsonl",
    {
      schema: {
        body: {
          type: "object",
          required: ["document"],
          additionalProperties: false,
          properties: {
            document: { type: "string", minLength: 1, maxLength: 1_000_000 },
          },
        },
      },
    },
    async (request, reply) => {
      const principal = requirePrincipal(request, reply);
      if (!principal) return;
      const events = parseJsonlEvents(request.body.document);
      const results: Array<{
        idempotencyKey: string;
        ingestionId: string;
        sha256: string;
        replayed: boolean;
      }> = [];
      for (const event of events) {
        const result = await ingestAuthorizedSource(
          ingestion.objects,
          ingestion.store,
          {
            organizationId: principal.organizationId,
            workspaceId: parseUuid(request.params.workspaceId),
            projectId: parseUuid(request.params.projectId),
            sessionId: event.sessionId,
            idempotencyKey: event.idempotencyKey,
            mediaType: event.mediaType,
            filename: event.filename,
            contentBase64: event.contentBase64,
            maxBytes: ingestion.maxBytes,
          },
        );
        if (result.status === "rejected") {
          return reply.code(422).send({ error: result.error });
        }
        results.push(accepted(event.idempotencyKey, result));
      }
      return reply.code(201).send({ count: results.length, results });
    },
  );
}

function requirePrincipal(
  request: FastifyRequest,
  reply: FastifyReply,
): Principal | null {
  const principal = request.principal;
  if (!principal) {
    void reply.code(401).send({ error: "unauthorized" });
    return null;
  }
  return principal;
}

async function readText(
  ingestion: IngestionRuntime,
  mediaType: string,
  sizeBytes: number,
  sha256: string,
): Promise<string | undefined> {
  const textual =
    mediaType.startsWith("text/") || mediaType === "application/json";
  if (!textual || sizeBytes > TEXT_LIMIT) return undefined;
  const bytes = await ingestion.objects.read(sha256);
  return new TextDecoder().decode(bytes);
}

function accepted(
  idempotencyKey: string,
  result: Extract<IngestResult, { status: "queued" }>,
): {
  idempotencyKey: string;
  ingestionId: string;
  sha256: string;
  replayed: boolean;
} {
  return {
    idempotencyKey,
    ingestionId: result.ingestionId,
    sha256: result.sha256,
    replayed: result.replayed,
  };
}
