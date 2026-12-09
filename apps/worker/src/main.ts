import {
  loadConfig,
  publicErrorText,
  secretMaterial,
} from "@universal-brain/config";
import {
  checkReadiness,
  createCanonicalStore,
  createIndexerStore,
  createKnowledgeStore,
  createPool,
  createRedis,
  migrate,
  publishOutboxMessage,
} from "@universal-brain/database";
import {
  dispatchOutbox,
  extractPending,
  OUTBOX_ATTEMPT_LIMIT,
  runProjectScan,
  settleScanAttempt,
} from "@universal-brain/ingestion-engine";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { clearWorkerHeartbeat, writeWorkerHeartbeat } from "./heartbeat.js";
import { runWorker } from "./worker.js";

const SHUTDOWN_MS = 10_000;

function log(
  level: string,
  message: string,
  fields: Record<string, unknown> = {},
): void {
  process.stdout.write(
    `${JSON.stringify({ level, message, time: new Date().toISOString(), ...fields })}\n`,
  );
}

async function main(): Promise<void> {
  const config = loadConfig();
  const secrets = secretMaterial(config);
  const pool = createPool(config.databaseUrl);
  const redis = createRedis(config.redisUrl, "service");
  const controller = new AbortController();
  let shutdownTimer: NodeJS.Timeout | undefined;

  const fail = (error: unknown): void => {
    process.stderr.write(`${publicErrorText(error, secrets)}\n`);
    process.exit(1);
  };

  const stop = async (): Promise<void> => {
    try {
      await pool.end();
    } catch {
      // The pool may already be closed.
    }
    redis.disconnect();
  };

  const requestShutdown = (signal: string): void => {
    log("info", "shutdown_requested", { signal });
    if (!shutdownTimer) {
      shutdownTimer = setTimeout(() => {
        process.stderr.write("shutdown_timeout\n");
        process.exit(1);
      }, SHUTDOWN_MS);
    }
    controller.abort();
  };

  process.on("SIGTERM", () => {
    requestShutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    requestShutdown("SIGINT");
  });

  try {
    await clearWorkerHeartbeat();
    const objects = createFilesystemObjectStore(config.objectStorePath);
    const knowledge = createKnowledgeStore(pool);
    const migrated = await migrate(pool, config.migrationsDir);
    log("info", "migrations_checked", { applied: migrated.applied });
    await runWorker({
      check: () => checkReadiness(pool, redis),
      intervalMs: config.workerCheckIntervalMs,
      onDegraded: (report) => {
        log("warn", "connectivity_degraded", { checks: report.checks });
      },
      onHeartbeat: async () => {
        try {
          await writeWorkerHeartbeat();
        } catch {
          log("error", "heartbeat_write_failed");
        }
      },
      dispatch: async () => {
        const indexer = createIndexerStore(pool);
        await dispatchOutbox(
          createCanonicalStore(pool),
          async (message) => {
            if (message.payload.kind !== "scan") {
              await publishOutboxMessage(redis, message);
              return;
            }
            const scanRunId = message.payload.scanRunId;
            await settleScanAttempt({
              attempts: message.attempts,
              limit: OUTBOX_ATTEMPT_LIMIT,
              run: () =>
                runProjectScan({
                  scanRunId,
                  store: indexer,
                  objects,
                  maxBytes: config.ingestMaxBytes,
                  scanRoots: config.scanRoots,
                }),
              fail: () => indexer.failScan(scanRunId, "scan_failed"),
            });
          },
          config.workerBatch,
        );
        try {
          await extractPending(knowledge, objects, config.workerBatch);
        } catch (error: unknown) {
          const name = error instanceof Error ? error.name : "Error";
          log("error", "extraction_failed", { name });
        }
      },
      onDispatchError: (error: unknown) => {
        const name = error instanceof Error ? error.name : "Error";
        log("error", "outbox_dispatch_failed", { name });
      },
      signal: controller.signal,
    });
    await stop();
    process.exit(0);
  } catch (error) {
    await stop();
    fail(error);
  }
}

void main();
