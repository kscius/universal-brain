import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { LlmProviderStatus } from "@universal-brain/config";
import type { ReadinessReport } from "@universal-brain/database";
import { DomainError } from "@universal-brain/domain";
import {
  registerM1Routes,
  statusForDomainCode,
  type IngestionRuntime,
} from "./catalog-routes.js";

export type { IngestionRuntime };

export interface ApiServiceInfo {
  readonly name: "universal-brain";
  readonly version: string;
  readonly milestone: "M1";
  readonly llmProviders: readonly LlmProviderStatus[];
}

export interface ApiDependencies {
  readonly checkReady: () => Promise<ReadinessReport>;
  readonly service: ApiServiceInfo;
  readonly ingestion: IngestionRuntime;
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
  registerM1Routes(app, deps.ingestion);

  return app;
}
