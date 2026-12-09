import type { FastifyInstance } from "fastify";
import {
  resourceProfile,
  type ResourceProfileName,
} from "@universal-brain/config";

export interface OperationsRead {
  readonly profile: ResourceProfileName;
  readonly retention: number;
  readonly backupSets: number;
  readonly outboxOpen: number;
  readonly outboxDead: number;
  readonly rssBytes: number;
  readonly heapUsedBytes: number;
}

export function registerOperationsRoutes(
  app: FastifyInstance,
  read: () => Promise<OperationsRead>,
): void {
  app.get("/api/v1/organizations/:organizationId/operations", async () => {
    const sample = await read();
    const profile = resourceProfile(sample.profile);
    return {
      profile: profile.name,
      measured: profile.measured,
      workerBatch: profile.workerBatch,
      caps: {
        postgres: profile.postgres,
        redis: profile.redis,
        api: profile.api,
        worker: profile.worker,
        mcp: profile.mcp,
      },
      process: {
        rssBytes: sample.rssBytes,
        heapUsedBytes: sample.heapUsedBytes,
      },
      backups: {
        retention: sample.retention,
        setCount: sample.backupSets,
      },
      outbox: { open: sample.outboxOpen, dead: sample.outboxDead },
    };
  });
}
