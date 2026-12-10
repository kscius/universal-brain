import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import {
  DomainError,
  objectRelativePath,
  parseUuid,
  sha256Hex,
  type ObjectStore,
} from "@universal-brain/domain";
import {
  BackupError,
  pathsOverlap,
  pruneBackupSets,
  resolveBackupChild,
  resolveExportChild,
} from "./paths.js";
import { createSealer, openSealed, sealBytes } from "./seal.js";

const DATA_TABLES = [
  "organizations",
  "workspaces",
  "projects",
  "agents",
  "sessions",
  "source_objects",
  "events",
  "ingestion_requests",
  "outbox_events",
  "api_keys",
  "knowledge_records",
  "entities",
  "relations",
  "extraction_runs",
  "project_roots",
  "scan_runs",
  "project_snapshots",
  "snapshot_entries",
  "persistence_markers",
  "audit_events",
] as const;

const SELF_FK = new Set(["conflict_with", "superseded_by"]);

const PROJECT_FILTER = `project_id IN (
  SELECT p.id FROM projects p
  JOIN workspaces w ON w.id = p.workspace_id
  WHERE w.organization_id = current_setting('ub.organization_id')::uuid
)`;

const EXPORT_FILTERS: Record<string, string> = {
  organizations: "id = current_setting('ub.organization_id')::uuid",
  workspaces: "organization_id = current_setting('ub.organization_id')::uuid",
  api_keys: "organization_id = current_setting('ub.organization_id')::uuid",
  audit_events: "organization_id = current_setting('ub.organization_id')::uuid",
  projects: `workspace_id IN (
    SELECT id FROM workspaces
    WHERE organization_id = current_setting('ub.organization_id')::uuid
  )`,
  agents: PROJECT_FILTER,
  sessions: PROJECT_FILTER,
  source_objects: PROJECT_FILTER,
  events: PROJECT_FILTER,
  ingestion_requests: PROJECT_FILTER,
  outbox_events: PROJECT_FILTER,
  knowledge_records: PROJECT_FILTER,
  entities: PROJECT_FILTER,
  relations: PROJECT_FILTER,
  extraction_runs: PROJECT_FILTER,
  project_roots: PROJECT_FILTER,
  scan_runs: PROJECT_FILTER,
  project_snapshots: PROJECT_FILTER,
  snapshot_entries: `snapshot_id IN (
    SELECT s.id FROM project_snapshots s
    WHERE s.${PROJECT_FILTER}
  )`,
};

interface Column {
  readonly name: string;
  readonly pgType: string;
}

interface Manifest {
  readonly kind: "backup" | "export";
  readonly schemaVersion: string;
  readonly objectCount: number;
  readonly objects: readonly {
    readonly sha256: string;
    readonly size: number;
  }[];
  readonly createdAt: string;
}

export function createBackupPool(databaseUrl: string): pg.Pool {
  return new pg.Pool({
    connectionString: databaseUrl,
    application_name: "universal-brain-backup",
    max: 1,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
    query_timeout: 120_000,
  });
}

export async function createBackup(input: {
  readonly pool: pg.Pool;
  readonly objects: ObjectStore;
  readonly objectRoot: string;
  readonly backupRoot: string;
  readonly retention: number;
  readonly encryptionKey?: Uint8Array | null;
}): Promise<{ backupId: string; objectCount: number }> {
  assertSeparateRoots(input.objectRoot, input.backupRoot);
  const backupId = backupStamp(new Date());
  const directory = resolveBackupChild(input.backupRoot, backupId);
  const encryptionKey = input.encryptionKey ?? null;
  await writeSnapshot({
    ...input,
    directory,
    kind: "backup",
    organizationId: null,
    encryptionKey,
  });
  await pruneBackupSets(input.backupRoot, input.retention);
  const manifest = await readManifest(
    directory,
    encryptionKey !== null,
    encryptionKey,
  );
  return { backupId, objectCount: manifest.objectCount };
}

export async function exportOrganization(input: {
  readonly pool: pg.Pool;
  readonly objects: ObjectStore;
  readonly objectRoot: string;
  readonly backupRoot: string;
  readonly organizationId: string;
  readonly encryptionKey?: Uint8Array | null;
}): Promise<{ exportId: string; tables: number; objectCount: number }> {
  assertSeparateRoots(input.objectRoot, input.backupRoot);
  const organizationId = parseUuid(input.organizationId);
  const exportId = randomUUID();
  const directory = resolveExportChild(input.backupRoot, exportId);
  const encryptionKey = input.encryptionKey ?? null;
  await writeSnapshot({
    ...input,
    directory,
    kind: "export",
    organizationId,
    encryptionKey,
  });
  const manifest = await readManifest(
    directory,
    encryptionKey !== null,
    encryptionKey,
  );
  return {
    exportId,
    tables: Object.keys(EXPORT_FILTERS).length,
    objectCount: manifest.objectCount,
  };
}

export async function restoreBackup(input: {
  readonly pool: pg.Pool;
  readonly objects: ObjectStore;
  readonly objectRoot: string;
  readonly backupRoot: string;
  readonly backupId: string;
  readonly encryptionKey?: Uint8Array | null;
}): Promise<void> {
  assertSeparateRoots(input.objectRoot, input.backupRoot);
  const directory = resolveBackupChild(input.backupRoot, input.backupId);
  const encryptionKey = input.encryptionKey ?? null;
  const sealed = await backupSealed(directory);
  if (sealed && encryptionKey === null) {
    throw new BackupError("backup_key_required");
  }
  const manifest = await readManifest(directory, sealed, encryptionKey);
  if (manifest.kind !== "backup") throw new BackupError("backup_kind_rejected");
  const verified = await verifyObjects(
    directory,
    manifest,
    sealed,
    encryptionKey,
  );
  for (const table of DATA_TABLES) {
    await readPayload(
      path.join(directory, "tables", `${table}.jsonl`),
      sealed,
      encryptionKey,
    );
  }
  const client = await input.pool.connect();
  try {
    await client.query("SET statement_timeout = '120s'");
    await client.query("BEGIN");
    try {
      const columns = await loadColumns(client);
      const version = await latestVersion(client);
      if (version !== manifest.schemaVersion) {
        throw new BackupError("backup_version_mismatch");
      }
      const listed = DATA_TABLES.map((table) => quoteIdent(table)).join(", ");
      await client.query(`TRUNCATE ${listed}`);
      for (const table of DATA_TABLES) {
        const tableColumns = columns.get(table);
        if (!tableColumns) throw new BackupError("backup_schema_unexpected");
        await insertTable(
          client,
          directory,
          table,
          tableColumns,
          sealed,
          encryptionKey,
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
  for (const item of verified) {
    await input.objects.put(item.bytes);
  }
}

async function writeSnapshot(input: {
  readonly pool: pg.Pool;
  readonly objects: ObjectStore;
  readonly directory: string;
  readonly kind: "backup" | "export";
  readonly organizationId: string | null;
  readonly encryptionKey: Uint8Array | null;
}): Promise<void> {
  await mkdir(input.directory, { recursive: true, mode: 0o700 });
  if (input.encryptionKey) {
    await writePrivate(
      path.join(input.directory, "encryption.json"),
      `${JSON.stringify({ v: 1, alg: "aes-256-gcm" })}\n`,
    );
  }
  const client = await input.pool.connect();
  try {
    await client.query("SET statement_timeout = '120s'");
    if (input.organizationId) {
      const found = await client.query(
        "SELECT 1 FROM organizations WHERE id = $1",
        [input.organizationId],
      );
      if (found.rowCount !== 1) throw new DomainError("scope_not_found");
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    try {
      if (input.organizationId) {
        await client.query(
          "SELECT set_config('ub.organization_id', $1, true)",
          [input.organizationId],
        );
      }
      await mkdir(path.join(input.directory, "tables"), {
        recursive: true,
        mode: 0o700,
      });
      const columns = await loadColumns(client);
      const schemaVersion = await latestVersion(client);
      const tables = input.kind === "backup" ? DATA_TABLES : exportTables();
      for (const table of tables) {
        const tableColumns = columns.get(table);
        if (!tableColumns) throw new BackupError("backup_schema_unexpected");
        await streamTable(
          client,
          input.directory,
          table,
          tableColumns,
          input.kind,
          input.encryptionKey,
        );
      }
      const objects = await copyReferencedObjects(
        client,
        input.objects,
        input.directory,
        input.kind,
        input.encryptionKey,
      );
      const manifestBody = `${JSON.stringify({
        kind: input.kind,
        schemaVersion,
        objectCount: objects.length,
        objects,
        createdAt: new Date().toISOString(),
      } satisfies Manifest)}\n`;
      await writePrivate(
        path.join(input.directory, "manifest.json"),
        input.encryptionKey
          ? sealBytes(input.encryptionKey, Buffer.from(manifestBody))
          : manifestBody,
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } catch (error) {
    await rm(input.directory, { recursive: true, force: true });
    throw error;
  } finally {
    client.release();
  }
}

async function streamTable(
  client: pg.PoolClient,
  directory: string,
  table: string,
  columns: readonly Column[],
  kind: "backup" | "export",
  encryptionKey: Uint8Array | null,
): Promise<void> {
  const names = columns.map((column) => quoteIdent(column.name)).join(", ");
  const filter = kind === "export" ? EXPORT_FILTERS[table] : undefined;
  if (kind === "export" && !filter)
    throw new BackupError("backup_schema_unexpected");
  const where = filter ? ` WHERE ${filter}` : "";
  await client.query(
    `DECLARE dump_rows CURSOR FOR SELECT to_jsonb(s)::text AS line FROM (SELECT ${names} FROM ${quoteIdent(table)}${where}) s`,
  );
  const handle = await open(
    path.join(directory, "tables", `${table}.jsonl`),
    "w",
    0o600,
  );
  await handle.chmod(0o600);
  const sealer = encryptionKey ? createSealer(encryptionKey) : null;
  try {
    if (sealer) await handle.write(sealer.header);
    for (;;) {
      const batch = await client.query<{ line: string }>(
        "FETCH 200 FROM dump_rows",
      );
      if (batch.rows.length === 0) break;
      for (const row of batch.rows) {
        const line = Buffer.from(`${row.line}\n`);
        await handle.write(sealer ? sealer.push(line) : line);
      }
    }
    if (sealer) await handle.write(sealer.finish());
  } finally {
    await handle.close();
    await client.query("CLOSE dump_rows");
  }
}

async function copyReferencedObjects(
  client: pg.PoolClient,
  objects: ObjectStore,
  directory: string,
  kind: "backup" | "export",
  encryptionKey: Uint8Array | null,
): Promise<readonly { sha256: string; size: number }[]> {
  const where =
    kind === "export" ? ` WHERE ${EXPORT_FILTERS.source_objects}` : "";
  await client.query(
    `DECLARE dump_rows CURSOR FOR SELECT DISTINCT sha256, size_bytes FROM source_objects${where}`,
  );
  const listed: { sha256: string; size: number }[] = [];
  try {
    for (;;) {
      const batch = await client.query<{
        sha256: string;
        size_bytes: string | number;
      }>("FETCH 200 FROM dump_rows");
      if (batch.rows.length === 0) break;
      for (const row of batch.rows) {
        const bytes = await objects.read(row.sha256);
        if (sha256Hex(bytes) !== row.sha256) {
          throw new BackupError("backup_checksum_mismatch");
        }
        const size = bytes.byteLength;
        if (size !== Number(row.size_bytes)) {
          throw new BackupError("backup_checksum_mismatch");
        }
        await writePrivate(
          objectFile(directory, row.sha256),
          encryptionKey ? sealBytes(encryptionKey, bytes) : bytes,
        );
        listed.push({ sha256: row.sha256, size });
      }
    }
  } finally {
    await client.query("CLOSE dump_rows");
  }
  return listed;
}

async function verifyObjects(
  directory: string,
  manifest: Manifest,
  sealed: boolean,
  encryptionKey: Uint8Array | null,
): Promise<readonly { sha256: string; bytes: Uint8Array }[]> {
  if (manifest.objectCount !== manifest.objects.length) {
    throw new BackupError("backup_checksum_mismatch");
  }
  const verified = [];
  for (const item of manifest.objects) {
    const bytes = await readPayload(
      objectFile(directory, item.sha256),
      sealed,
      encryptionKey,
    );
    if (sha256Hex(bytes) !== item.sha256 || bytes.byteLength !== item.size) {
      throw new BackupError("backup_checksum_mismatch");
    }
    verified.push({ sha256: item.sha256, bytes });
  }
  return verified;
}

async function insertTable(
  client: pg.PoolClient,
  directory: string,
  table: string,
  columns: readonly Column[],
  sealed: boolean,
  encryptionKey: Uint8Array | null,
): Promise<void> {
  const text = (
    await readPayload(
      path.join(directory, "tables", `${table}.jsonl`),
      sealed,
      encryptionKey,
    )
  ).toString("utf8");
  const insertColumns =
    table === "knowledge_records"
      ? columns.filter((column) => !SELF_FK.has(column.name))
      : columns;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    await client.query(insertSql(table, insertColumns), [line]);
  }
  if (table !== "knowledge_records") return;
  for (const line of text.split("\n")) {
    if (line === "") continue;
    await client.query(
      `UPDATE knowledge_records AS k
       SET conflict_with = x.conflict_with, superseded_by = x.superseded_by
       FROM jsonb_to_record($1::jsonb) AS x(id uuid, conflict_with uuid, superseded_by uuid)
       WHERE k.id = x.id`,
      [line],
    );
  }
}

async function loadColumns(
  client: pg.PoolClient,
): Promise<ReadonlyMap<string, readonly Column[]>> {
  const tables = await client.query<{ name: string }>(
    `SELECT c.relname AS name
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'`,
  );
  const expected = new Set<string>([...DATA_TABLES, "schema_migrations"]);
  const found = tables.rows.map((row) => row.name).sort();
  const wanted = [...expected].sort();
  if (found.join() !== wanted.join()) {
    throw new BackupError("backup_schema_unexpected");
  }
  const result = await client.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    udt_name: string;
  }>(
    `SELECT table_name, column_name, data_type, udt_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND is_generated = 'NEVER'
     ORDER BY table_name, ordinal_position`,
  );
  const grouped = new Map<string, Column[]>();
  for (const row of result.rows) {
    if (
      !expected.has(row.table_name) ||
      row.table_name === "schema_migrations"
    ) {
      continue;
    }
    const columns = grouped.get(row.table_name) ?? [];
    columns.push({
      name: row.column_name,
      pgType: pgType(row.data_type, row.udt_name),
    });
    grouped.set(row.table_name, columns);
  }
  return grouped;
}

async function latestVersion(client: pg.PoolClient): Promise<string> {
  const result = await client.query<{ version: string }>(
    "SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1",
  );
  const version = result.rows[0]?.version;
  if (!version) throw new BackupError("backup_schema_unexpected");
  return version;
}

function insertSql(table: string, columns: readonly Column[]): string {
  const names = columns.map((column) => quoteIdent(column.name)).join(", ");
  const fields = columns
    .map((column) => `${quoteIdent(column.name)} ${column.pgType}`)
    .join(", ");
  const selected = columns.map((column) => quoteIdent(column.name)).join(", ");
  return `INSERT INTO ${quoteIdent(table)} (${names}) SELECT ${selected} FROM jsonb_to_record($1::jsonb) AS x(${fields})`;
}

function exportTables(): readonly string[] {
  return DATA_TABLES.filter((table) => table in EXPORT_FILTERS);
}

function objectFile(directory: string, sha256: string): string {
  const relative = objectRelativePath(sha256);
  const root = path.resolve(directory, "objects");
  const target = path.resolve(root, relative);
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new BackupError("backup_path_rejected");
  }
  return target;
}

async function backupSealed(directory: string): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(path.join(directory, "encryption.json"), "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return false;
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new BackupError("backup_manifest_rejected");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new BackupError("backup_manifest_rejected");
  }
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1 || record.alg !== "aes-256-gcm") {
    throw new BackupError("backup_manifest_rejected");
  }
  return true;
}

async function readPayload(
  file: string,
  sealed: boolean,
  encryptionKey: Uint8Array | null,
): Promise<Buffer> {
  const stored = await readFile(file);
  if (!sealed) return stored;
  if (!encryptionKey) throw new BackupError("backup_key_required");
  return openSealed(encryptionKey, stored);
}

async function readManifest(
  directory: string,
  sealed: boolean,
  encryptionKey: Uint8Array | null,
): Promise<Manifest> {
  const parsed: unknown = JSON.parse(
    (
      await readPayload(
        path.join(directory, "manifest.json"),
        sealed,
        encryptionKey,
      )
    ).toString("utf8"),
  );
  if (!isManifest(parsed)) throw new BackupError("backup_manifest_rejected");
  return parsed;
}

function isManifest(value: unknown): value is Manifest {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record.kind !== "backup" && record.kind !== "export") return false;
  if (typeof record.schemaVersion !== "string") return false;
  if (typeof record.objectCount !== "number") return false;
  if (typeof record.createdAt !== "string") return false;
  if (!Array.isArray(record.objects)) return false;
  return record.objects.every((item) => {
    if (typeof item !== "object" || item === null) return false;
    const object = item as Record<string, unknown>;
    return typeof object.sha256 === "string" && typeof object.size === "number";
  });
}

async function writePrivate(
  file: string,
  contents: string | Uint8Array,
): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const handle = await open(file, "w", 0o600);
  await handle.chmod(0o600);
  try {
    if (typeof contents === "string") {
      await handle.write(contents);
    } else {
      await handle.write(Buffer.from(contents));
    }
  } finally {
    await handle.close();
  }
}

function assertSeparateRoots(objectRoot: string, backupRoot: string): void {
  if (pathsOverlap(objectRoot, backupRoot)) {
    throw new BackupError("backup_overlap");
  }
}

function backupStamp(now: Date): string {
  const stamp = now
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/[-:]/g, "");
  const id = `backup-${stamp}`;
  if (!/^backup-[0-9]{8}T[0-9]{6}Z$/.test(id)) {
    throw new BackupError("backup_path_rejected");
  }
  return id;
}

function quoteIdent(value: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(value))
    throw new BackupError("backup_identifier_rejected");
  return `"${value}"`;
}

function pgType(dataType: string, udtName: string): string {
  if (dataType === "ARRAY") {
    if (udtName === "_text") return "text[]";
    throw new BackupError(`backup_type_unsupported:${udtName}`);
  }
  const mapped: Record<string, string> = {
    uuid: "uuid",
    text: "text",
    integer: "integer",
    bigint: "bigint",
    numeric: "numeric",
    boolean: "boolean",
    "timestamp with time zone": "timestamptz",
    jsonb: "jsonb",
  };
  const type = mapped[dataType];
  if (!type) throw new BackupError(`backup_type_unsupported:${dataType}`);
  return type;
}
