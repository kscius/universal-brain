import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { LlmProviderStatus } from "@universal-brain/config";
import type { ReadinessReport } from "@universal-brain/database";

export interface ApiServiceInfo {
  readonly name: "universal-brain";
  readonly version: string;
  readonly milestone: "M0";
  readonly llmProviders: readonly LlmProviderStatus[];
}

export interface ApiDependencies {
  readonly checkReady: () => Promise<ReadinessReport>;
  readonly service: ApiServiceInfo;
}

export function buildApp(
  deps: ApiDependencies,
  options?: { logger?: FastifyServerOptions["logger"] },
): FastifyInstance {
  const app = Fastify({
    logger: options?.logger ?? false,
    trustProxy: false,
  });

  app.setErrorHandler((error, request, reply) => {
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

  return app;
}
