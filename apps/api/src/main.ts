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
} from "@universal-brain/database";
import { hashApiKey, parseApiKeyHeader } from "@universal-brain/domain";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { buildApp } from "./app.js";

const SHUTDOWN_MS = 10_000;

async function main(): Promise<void> {
  const config = loadConfig();
  const secrets = secretMaterial(config);
  const pool = createPool(config.databaseUrl);
  const redis = createRedis(config.redisUrl, "service");

  const shutdownState = { closing: false };

  const fail = (error: unknown): void => {
    process.stderr.write(`${publicErrorText(error, secrets)}\n`);
    process.exit(1);
  };

  process.on("unhandledRejection", (error: unknown) => {
    fail(error);
  });

  try {
    const migrated = await migrate(pool, config.migrationsDir);
    const store = createCanonicalStore(pool);
    const app = buildApp(
      {
        checkReady: () => checkReadiness(pool, redis),
        service: {
          name: "universal-brain",
          version: "0.1.0",
          milestone: "M4",
          llmProviders: config.llmProviders,
        },
        ingestion: {
          maxBytes: config.ingestMaxBytes,
          objects: createFilesystemObjectStore(config.objectStorePath),
          store,
        },
        knowledge: createKnowledgeStore(pool),
        indexer: createIndexerStore(pool),
        scanRoots: config.scanRoots,
        access: {
          authenticate: async (authorization) => {
            const secret = parseApiKeyHeader(authorization);
            if (!secret) return null;
            return store.findActiveKeyByHash(hashApiKey(secret));
          },
          ...(config.bootstrapToken
            ? { bootstrapToken: config.bootstrapToken }
            : {}),
        },
      },
      {
        logger: {
          level: config.logLevel,
          redact: ["req.headers.authorization", "req.headers.cookie"],
        },
      },
    );

    app.log.info({ applied: migrated.applied }, "migrations_checked");
    await app.listen({ host: config.apiHost, port: config.apiPort });

    const shutdown = async (signal: string): Promise<void> => {
      if (shutdownState.closing) return;
      shutdownState.closing = true;
      const timer = setTimeout(() => process.exit(1), SHUTDOWN_MS);
      timer.unref();
      app.log.info({ signal }, "shutdown_requested");
      try {
        await app.close();
        await pool.end();
        redis.disconnect();
        process.exit(0);
      } catch (error) {
        app.log.error(
          { detail: publicErrorText(error, secrets) },
          "shutdown_failed",
        );
        process.exit(1);
      }
    };

    process.on("SIGTERM", () => {
      void shutdown("SIGTERM");
    });
    process.on("SIGINT", () => {
      void shutdown("SIGINT");
    });
  } catch (error) {
    try {
      await pool.end();
    } catch {
      // The pool may never have connected.
    }
    redis.disconnect();
    fail(error);
  }
}

void main();
