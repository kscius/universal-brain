import { describe, expect, it } from "vitest";
import { ConfigError } from "./errors.js";
import { loadConfig } from "./env.js";

const databaseUrl =
  "postgres://universal_brain:db-secret-value@localhost:5432/universal_brain";
const redisUrl = "redis://localhost:6379";
const anthropicKey = "sk-ant-api03-this-is-only-a-test-value";
const rejectedCursorKey = "cursor-too-short";

function baseEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: "test",
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    ...overrides,
  };
}

describe("loadConfig", () => {
  it("defaults the ingest cap and rejects an unbounded value", () => {
    expect(loadConfig(baseEnv()).ingestMaxBytes).toBe(1_048_576);
    expect(loadConfig(baseEnv()).backupPath).toBe(
      "/var/lib/universal-brain/backups",
    );
    expect(loadConfig(baseEnv()).backupRetention).toBe(7);
    expect(loadConfig(baseEnv()).resourceProfile).toBe("standard");
    expect(loadConfig(baseEnv()).workerBatch).toBe(10);
    expect(loadConfig(baseEnv({ RESOURCE_PROFILE: "lite" })).workerBatch).toBe(
      5,
    );
    expect(() => loadConfig(baseEnv({ RESOURCE_PROFILE: "huge" }))).toThrow(
      ConfigError,
    );
    expect(loadConfig(baseEnv()).scanRoots).toEqual([]);
    expect(
      loadConfig(baseEnv({ SCAN_ROOTS: "/srv/work:/srv/other" })).scanRoots,
    ).toEqual(["/srv/work", "/srv/other"]);
    expect(() =>
      loadConfig(baseEnv({ INGEST_MAX_BYTES: "999999999" })),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig(
        baseEnv({
          OBJECT_STORE_PATH: "/tmp/objects",
          BACKUP_PATH: "/tmp/objects/backups",
        }),
      ),
    ).toThrow(ConfigError);
  });

  it("accepts the three provider keys and reports only configured flags", () => {
    const config = loadConfig(
      baseEnv({
        ANTHROPIC_API_KEY: anthropicKey,
        OPENAI_API_KEY: "sk-openai-test-key-value-0001",
      }),
    );

    expect(config.llmProviders.map((provider) => provider.id)).toEqual([
      "anthropic",
      "openai",
      "cursor",
    ]);
    expect(config.llmProviders.map((provider) => provider.configured)).toEqual([
      true,
      true,
      false,
    ]);
    expect(config.llmCredentials.anthropic).toBe(anthropicKey);
    expect(config.llmCredentials.cursor).toBeUndefined();

    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain(anthropicKey);
    expect(serialized).not.toContain("db-secret-value");
    expect(serialized).not.toContain(databaseUrl);
    expect(JSON.parse(serialized)).not.toHaveProperty("databaseUrl");
  });

  it("treats blank provider keys as unset", () => {
    const config = loadConfig(
      baseEnv({
        ANTHROPIC_API_KEY: "   ",
        OPENAI_API_KEY: "",
      }),
    );
    expect(config.llmProviders.every((provider) => !provider.configured)).toBe(
      true,
    );
  });

  it("rejects a short provider key without echoing any secret", () => {
    expect.assertions(3);
    try {
      loadConfig(
        baseEnv({
          ANTHROPIC_API_KEY: anthropicKey,
          CURSOR_API_KEY: rejectedCursorKey,
        }),
      );
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = error instanceof Error ? error.message : "";
      expect(message).toContain("CURSOR_API_KEY");
      expect(message).not.toMatch(
        /db-secret-value|sk-ant-api03|cursor-too-short/,
      );
    }
  });

  it("accepts a 32-byte backup key and rejects a short one without echoing it", () => {
    const key = Buffer.alloc(32, 9).toString("base64");
    const loaded = loadConfig(baseEnv({ BACKUP_ENCRYPTION_KEY: key }));
    expect(
      Buffer.from(loaded.backupEncryptionKey ?? []).toString("base64"),
    ).toBe(key);
    expect(JSON.stringify(loaded)).not.toContain(key);
    const shortKey = Buffer.alloc(16, 3).toString("base64");
    expect(() =>
      loadConfig(baseEnv({ BACKUP_ENCRYPTION_KEY: shortKey })),
    ).toThrow(/BACKUP_ENCRYPTION_KEY/);
    try {
      loadConfig(baseEnv({ BACKUP_ENCRYPTION_KEY: shortKey }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      expect(message).not.toContain(shortKey);
    }
  });

  it("rejects the example database password without printing it", () => {
    expect(() =>
      loadConfig(
        baseEnv({
          DATABASE_URL:
            "postgres://universal_brain:replace-with-a-long-random-password@localhost:5432/universal_brain",
        }),
      ),
    ).toThrow(/placeholder password/);
  });

  it("names a missing database URL without reading unrelated secrets", () => {
    expect(() =>
      loadConfig({
        REDIS_URL: redisUrl,
        OPENAI_API_KEY: "sk-openai-test-key-value-0001",
      }),
    ).toThrow(/DATABASE_URL/);
  });
});
