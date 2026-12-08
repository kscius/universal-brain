import {
  loadConfig,
  publicErrorText,
  secretMaterial,
} from "@universal-brain/config";
import {
  checkReadiness,
  createCanonicalStore,
  createPool,
  createRedis,
  migrate,
} from "@universal-brain/database";
import { hashApiKey, parseApiKeyHeader } from "@universal-brain/domain";
import { createFilesystemObjectStore } from "@universal-brain/raw-storage";
import { buildMcpApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const secrets = secretMaterial(config);
  const pool = createPool(config.databaseUrl);
  const redis = createRedis(config.redisUrl, "service");
  const store = createCanonicalStore(pool);
  try {
    await migrate(pool, config.migrationsDir);
    const app = buildMcpApp({
      maxBytes: config.ingestMaxBytes,
      objects: createFilesystemObjectStore(config.objectStorePath),
      store,
      checkReady: () => checkReadiness(pool, redis),
      authenticate: async (authorization) => {
        const secret = parseApiKeyHeader(authorization);
        if (!secret) return null;
        return store.findActiveKeyByHash(hashApiKey(secret));
      },
    });
    await app.listen({ host: config.apiHost, port: config.mcpPort });
  } catch (error) {
    process.stderr.write(`${publicErrorText(error, secrets)}\n`);
    process.exit(1);
  }
}

void main();
