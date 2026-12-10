import path from "node:path";
import { z } from "zod";
import { ConfigError, redactSecrets } from "./errors.js";
import {
  resourceProfile,
  RESOURCE_PROFILE_NAMES,
  type ResourceProfileName,
} from "./profiles.js";
import { LLM_PROVIDERS, type LlmProviderStatus } from "./providers.js";

const SECRET_FIELDS = [
  "DATABASE_URL",
  "REDIS_URL",
  "POSTGRES_PASSWORD",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "CURSOR_API_KEY",
  "BOOTSTRAP_TOKEN",
  "BACKUP_ENCRYPTION_KEY",
] as const;

const PLACEHOLDER_PASSWORD = "replace-with-a-long-random-password";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  DATABASE_URL: z
    .string()
    .refine((value) => /^postgres(ql)?:\/\/\S+$/.test(value), {
      error: "must be a postgres:// or postgresql:// URL without spaces",
    })
    .refine((value) => !value.includes(PLACEHOLDER_PASSWORD), {
      error: "uses the example placeholder password",
    }),
  REDIS_URL: z.string().refine((value) => /^rediss?:\/\/\S+$/.test(value), {
    error: "must be a redis:// or rediss:// URL without spaces",
  }),
  MIGRATIONS_DIR: z
    .string()
    .min(1)
    .default("infrastructure/postgres/migrations"),
  OBJECT_STORE_PATH: z
    .string()
    .min(1)
    .default("/var/lib/universal-brain/objects"),
  INGEST_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(8_388_608)
    .default(1_048_576),
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  WORKER_CHECK_INTERVAL_MS: z.coerce
    .number()
    .int()
    .min(5_000)
    .max(300_000)
    .default(30_000),
  ANTHROPIC_API_KEY: optionalSecret(),
  OPENAI_API_KEY: optionalSecret(),
  CURSOR_API_KEY: optionalSecret(),
  BOOTSTRAP_TOKEN: optionalSecret(),
  MCP_PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  SCAN_ROOTS: z.string().default(""),
  BACKUP_PATH: z.string().min(1).default("/var/lib/universal-brain/backups"),
  BACKUP_RETENTION: z.coerce.number().int().min(1).max(100).default(7),
  BACKUP_ENCRYPTION_KEY: z
    .string()
    .refine((value) => encryptionKeyBytes(value) !== null, {
      error: "must be 32 bytes of standard base64",
    })
    .optional(),
  RESOURCE_PROFILE: z.enum(RESOURCE_PROFILE_NAMES).default("standard"),
});

function encryptionKeyBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const decoded = Buffer.from(value, "base64");
  if (decoded.length !== 32 || decoded.toString("base64") !== value)
    return null;
  return decoded;
}

function splitScanRoots(value: string): readonly string[] {
  if (value.trim() === "") return [];
  return value
    .split(":")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function optionalSecret() {
  return z
    .string()
    .min(20, { error: "present but rejected" })
    .refine((value) => !/\s/.test(value), { error: "present but rejected" })
    .optional();
}

export interface LlmCredentials {
  readonly anthropic?: string;
  readonly openai?: string;
  readonly cursor?: string;
  toJSON(): Record<LlmProviderStatus["id"], "configured" | "unset">;
}

export interface AppConfigPublic {
  readonly nodeEnv: "development" | "test" | "production";
  readonly logLevel:
    "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "silent";
  readonly migrationsDir: string;
  readonly objectStorePath: string;
  readonly ingestMaxBytes: number;
  readonly apiHost: string;
  readonly apiPort: number;
  readonly workerCheckIntervalMs: number;
  readonly scanRoots: readonly string[];
  readonly backupPath: string;
  readonly backupRetention: number;
  readonly resourceProfile: ResourceProfileName;
  readonly workerBatch: number;
  readonly llmProviders: readonly LlmProviderStatus[];
}

export interface AppConfig extends AppConfigPublic {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly llmCredentials: LlmCredentials;
  readonly bootstrapToken?: string;
  readonly backupEncryptionKey: Uint8Array | null;
  readonly mcpPort: number;
  toJSON(): AppConfigPublic;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const selected = selectEnv(source);
  const parsed = envSchema.safeParse(selected);
  if (!parsed.success) {
    throw configError(parsed.error, source);
  }

  const data = parsed.data;
  if (storagePathsOverlap(data.OBJECT_STORE_PATH, data.BACKUP_PATH)) {
    throw new ConfigError(
      ["BACKUP_PATH"],
      "Invalid configuration:\nBACKUP_PATH: overlaps OBJECT_STORE_PATH",
    );
  }
  const credentials = {
    anthropic: data.ANTHROPIC_API_KEY,
    openai: data.OPENAI_API_KEY,
    cursor: data.CURSOR_API_KEY,
  };
  const llmProviders: readonly LlmProviderStatus[] = LLM_PROVIDERS.map(
    (provider) => ({
      id: provider.id,
      product: provider.product,
      configured: Boolean(credentials[provider.id]),
    }),
  );
  const llmCredentials = sealCredentials(credentials);

  const config: AppConfig = {
    nodeEnv: data.NODE_ENV,
    logLevel: data.LOG_LEVEL,
    databaseUrl: data.DATABASE_URL,
    redisUrl: data.REDIS_URL,
    migrationsDir: data.MIGRATIONS_DIR,
    objectStorePath: data.OBJECT_STORE_PATH,
    ingestMaxBytes: data.INGEST_MAX_BYTES,
    apiHost: data.API_HOST,
    apiPort: data.API_PORT,
    workerCheckIntervalMs: data.WORKER_CHECK_INTERVAL_MS,
    scanRoots: splitScanRoots(data.SCAN_ROOTS),
    backupPath: data.BACKUP_PATH,
    backupRetention: data.BACKUP_RETENTION,
    backupEncryptionKey: data.BACKUP_ENCRYPTION_KEY
      ? encryptionKeyBytes(data.BACKUP_ENCRYPTION_KEY)
      : null,
    resourceProfile: data.RESOURCE_PROFILE,
    workerBatch: resourceProfile(data.RESOURCE_PROFILE).workerBatch,
    llmProviders,
    llmCredentials,
    ...(data.BOOTSTRAP_TOKEN ? { bootstrapToken: data.BOOTSTRAP_TOKEN } : {}),
    mcpPort: data.MCP_PORT,
    toJSON(): AppConfigPublic {
      return {
        nodeEnv: data.NODE_ENV,
        logLevel: data.LOG_LEVEL,
        migrationsDir: data.MIGRATIONS_DIR,
        objectStorePath: data.OBJECT_STORE_PATH,
        ingestMaxBytes: data.INGEST_MAX_BYTES,
        apiHost: data.API_HOST,
        apiPort: data.API_PORT,
        workerCheckIntervalMs: data.WORKER_CHECK_INTERVAL_MS,
        scanRoots: splitScanRoots(data.SCAN_ROOTS),
        backupPath: data.BACKUP_PATH,
        backupRetention: data.BACKUP_RETENTION,
        resourceProfile: data.RESOURCE_PROFILE,
        workerBatch: resourceProfile(data.RESOURCE_PROFILE).workerBatch,
        llmProviders,
      };
    },
  };
  return config;
}

export function secretMaterial(
  config: AppConfig,
  source: NodeJS.ProcessEnv = process.env,
): string[] {
  const values = [
    config.databaseUrl,
    config.redisUrl,
    config.llmCredentials.anthropic,
    config.llmCredentials.openai,
    config.llmCredentials.cursor,
    config.bootstrapToken,
    source.POSTGRES_PASSWORD,
    source.BOOTSTRAP_TOKEN,
    source.BACKUP_ENCRYPTION_KEY,
    config.backupEncryptionKey
      ? Buffer.from(config.backupEncryptionKey).toString("base64")
      : undefined,
  ];
  for (const urlValue of [config.databaseUrl, config.redisUrl]) {
    try {
      const parsed = new URL(urlValue);
      if (parsed.password) values.push(decodeURIComponent(parsed.password));
    } catch {
      // Validated URLs still go through the raw-value redaction above.
    }
  }
  return values.filter((value): value is string => Boolean(value));
}

function storagePathsOverlap(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

function selectEnv(source: NodeJS.ProcessEnv): Record<string, string> {
  const selected: Record<string, string> = {};
  for (const key of Object.keys(envSchema.shape)) {
    const value = source[key];
    if (typeof value === "string" && value.trim() !== "") {
      selected[key] = value.trim();
    }
  }
  return selected;
}

function sealCredentials(values: {
  anthropic: string | undefined;
  openai: string | undefined;
  cursor: string | undefined;
}): LlmCredentials {
  return {
    ...(values.anthropic ? { anthropic: values.anthropic } : {}),
    ...(values.openai ? { openai: values.openai } : {}),
    ...(values.cursor ? { cursor: values.cursor } : {}),
    toJSON() {
      return {
        anthropic: values.anthropic ? "configured" : "unset",
        openai: values.openai ? "configured" : "unset",
        cursor: values.cursor ? "configured" : "unset",
      };
    },
  };
}

function configError(
  error: z.ZodError,
  source: NodeJS.ProcessEnv,
): ConfigError {
  const secrets = SECRET_FIELDS.flatMap((key) => {
    const value = source[key];
    return value ? [value] : [];
  });
  const lines = new Map<string, string>();
  for (const issue of error.issues) {
    const field = issue.path.map(String).join(".") || "env";
    const detail = redactSecrets(safeIssueText(issue), secrets);
    lines.set(field, `${field}: ${detail}`);
  }
  const fields = [...lines.keys()];
  return new ConfigError(
    fields,
    `Invalid configuration:\n${[...lines.values()].join("\n")}`,
  );
}

function safeIssueText(issue: z.core.$ZodIssue): string {
  if (issue.code === "custom") return issue.message;
  if (issue.code === "invalid_type") return "required";
  if (issue.code === "too_small") return "too short";
  if (issue.code === "too_big") return "too long";
  if (issue.code === "invalid_value") return "unsupported value";
  return "invalid";
}
