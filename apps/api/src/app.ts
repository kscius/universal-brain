import { randomUUID } from "node:crypto";
import Fastify, {
  type FastifyInstance,
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import type { LlmProviderStatus } from "@universal-brain/config";
import type { ReadinessReport } from "@universal-brain/database";
import {
  DomainError,
  generateApiKey,
  parseName,
  parseUuid,
  PROVIDER_CAPABILITIES,
  scopesAllow,
  secretMatches,
  type ApiScope,
  type IndexerStore,
  type KnowledgeStore,
  type Principal,
} from "@universal-brain/domain";
import {
  registerM1Routes,
  statusForDomainCode,
  type IngestionRuntime,
} from "./catalog-routes.js";
import {
  registerExportRoutes,
  type OrganizationExporter,
} from "./export-routes.js";
import { registerIndexerRoutes } from "./indexer-routes.js";
import { registerKnowledgeRoutes } from "./knowledge-routes.js";
import { registerM2Routes } from "./m2-routes.js";
import {
  registerOperationsRoutes,
  type OperationsRead,
} from "./operations-routes.js";

declare module "fastify" {
  interface FastifyRequest {
    principal?: Principal;
  }
}

export interface AccessGate {
  authenticate(authorization: string | undefined): Promise<Principal | null>;
  readonly bootstrapToken?: string;
}

export type { IngestionRuntime };

export interface ApiServiceInfo {
  readonly name: "universal-brain";
  readonly version: string;
  readonly milestone: "M5";
  readonly llmProviders: readonly LlmProviderStatus[];
}

export interface ApiDependencies {
  readonly checkReady: () => Promise<ReadinessReport>;
  readonly service: ApiServiceInfo;
  readonly ingestion: IngestionRuntime;
  readonly knowledge?: KnowledgeStore;
  readonly indexer?: IndexerStore;
  readonly exporter?: OrganizationExporter;
  readonly scanRoots?: readonly string[];
  readonly access?: AccessGate;
  readonly operations?: () => Promise<OperationsRead>;
}

export function buildApp(
  deps: ApiDependencies,
  options?: { logger?: FastifyServerOptions["logger"] },
): FastifyInstance {
  const app = Fastify({
    logger: options?.logger ?? false,
    trustProxy: false,
    bodyLimit: deps.ingestion.maxBytes * 2 + 65_536,
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof DomainError) {
      const status = statusForDomainCode(error.code);
      if (status !== undefined) {
        return reply.code(status).send({ error: error.code });
      }
    }
    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : undefined;
    if (statusCode === 400) {
      return reply.code(400).send({ error: "validation_error" });
    }
    if (statusCode === 413) {
      return reply.code(413).send({ error: "content_too_large" });
    }
    const name = error instanceof Error ? error.name : "Error";
    request.log.error({ name }, "request_failed");
    return reply.code(500).send({ error: "internal_error" });
  });

  app.get("/health/live", async () => ({ status: "live" }));

  app.get("/health/ready", async (_request, reply) => {
    const report = await deps.checkReady();
    if (report.status !== "ready") {
      return reply.code(503).send(report);
    }
    return report;
  });

  app.get("/api/v1", async () => deps.service);
  app.get("/api/v1/providers", async () => ({
    providers: PROVIDER_CAPABILITIES,
  }));
  registerBootstrap(app, deps);
  const access = deps.access ?? { authenticate: async () => null };
  app.register(async (protectedRoutes) => {
    protectedRoutes.addHook("onRequest", async (request, reply) => {
      const principal = await access.authenticate(
        request.headers.authorization,
      );
      if (!principal) return reply.code(401).send({ error: "unauthorized" });
      request.principal = principal;
    });
    protectedRoutes.addHook("preHandler", async (request, reply) => {
      const principal = request.principal;
      if (!principal) return reply.code(401).send({ error: "unauthorized" });
      const organizationId = organizationParam(request);
      if (organizationId) {
        const parsed = parseUuid(organizationId);
        if (parsed !== principal.organizationId) {
          return reply.code(404).send({ error: "scope_not_found" });
        }
      }
      if (!scopesAllow(principal.scopes, scopeFor(request))) {
        return reply.code(403).send({ error: "forbidden" });
      }
    });
    registerM1Routes(protectedRoutes, deps.ingestion);
    registerM2Routes(protectedRoutes, deps.ingestion);
    if (deps.knowledge) {
      registerKnowledgeRoutes(protectedRoutes, deps.knowledge);
    }
    if (deps.indexer) {
      registerIndexerRoutes(
        protectedRoutes,
        deps.indexer,
        deps.scanRoots ?? [],
      );
    }
    if (deps.exporter) {
      registerExportRoutes(
        protectedRoutes,
        deps.exporter,
        deps.ingestion.store,
      );
    }
    if (deps.operations) {
      registerOperationsRoutes(protectedRoutes, deps.operations);
    }
  });

  return app;
}

function registerBootstrap(app: FastifyInstance, deps: ApiDependencies): void {
  app.post<{ Body: { organizationName: string; keyName: string } }>(
    "/api/v1/bootstrap",
    {
      schema: {
        body: {
          type: "object",
          required: ["organizationName", "keyName"],
          additionalProperties: false,
          properties: {
            organizationName: { type: "string", minLength: 1, maxLength: 200 },
            keyName: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const token = deps.access?.bootstrapToken;
      if (!token) {
        return reply.code(503).send({ error: "bootstrap_unconfigured" });
      }
      const header = request.headers.authorization;
      const provided = header?.startsWith("Bearer ")
        ? header.slice("Bearer ".length).trim()
        : "";
      if (!provided || !secretMatches(provided, token)) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      const organization = await deps.ingestion.store.createOrganization({
        id: randomUUID(),
        name: parseName(request.body.organizationName),
      });
      const generated = generateApiKey();
      const key = await deps.ingestion.store.createApiKey({
        id: randomUUID(),
        organizationId: organization.id,
        name: parseName(request.body.keyName),
        keyHash: generated.keyHash,
        scopes: ["admin"],
      });
      await deps.ingestion.store.appendAudit({
        id: randomUUID(),
        organizationId: organization.id,
        actorKeyId: null,
        action: "organization.bootstrapped",
        targetId: organization.id,
      });
      return reply.code(201).send({
        organizationId: organization.id,
        keyId: key.id,
        apiKey: generated.secret,
      });
    },
  );
}

function scopeFor(request: FastifyRequest): ApiScope {
  const path = request.url.split("?")[0] ?? request.url;
  if (path.endsWith("/audit") || path.endsWith("/operations")) return "admin";
  if (request.method === "GET" || request.method === "HEAD") return "read";
  if (path.endsWith("/ingestions") || path.endsWith("/imports/jsonl")) {
    return "ingest";
  }
  return "admin";
}

function organizationParam(request: FastifyRequest): string | undefined {
  const params = request.params as { organizationId?: string };
  return params.organizationId;
}
