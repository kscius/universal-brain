import { randomUUID } from "node:crypto";
import {
  diffManifests,
  DomainError,
  encodeCursor,
  parseUuid,
  type IndexerStore,
  type ListQuery,
  type Page,
  type ScopeIds,
  type ProjectRootRecord,
  type ScanDisposition,
  type ScanJob,
  type SnapshotEntryRecord,
  type SnapshotRecord,
  type StoredScanEntry,
} from "@universal-brain/domain";
import type { DatabasePool } from "./pool.js";

const PROJECT_IN_SCOPE = `
  FROM projects p
  JOIN workspaces w ON w.id = p.workspace_id
  WHERE p.id = $1 AND w.id = $2 AND w.organization_id = $3
`;

export function createIndexerStore(pool: DatabasePool): IndexerStore {
  return {
    registerRoot: (input) => registerRoot(pool, input),
    createScan: (input) => createScan(pool, input),
    getScanJob: (scanRunId) => getScanJob(pool, scanRunId),
    latestEntries: (projectId) => latestEntries(pool, projectId),
    saveSnapshot: (input) => saveSnapshot(pool, input),
    failScan: (scanRunId, errorCode) => failScan(pool, scanRunId, errorCode),
    listSnapshots: (query) => listSnapshots(pool, query),
    listEntries: (input) => listEntries(pool, input),
    diffSnapshot: (scope, snapshotId) => diffSnapshot(pool, scope, snapshotId),
  };
}

async function projectInScope(
  pool: DatabasePool,
  scope: { organizationId: string; workspaceId: string; projectId: string },
): Promise<boolean> {
  const result = await pool.query(`SELECT p.id ${PROJECT_IN_SCOPE}`, [
    parseUuid(scope.projectId),
    parseUuid(scope.workspaceId),
    parseUuid(scope.organizationId),
  ]);
  return Boolean(result.rows[0]);
}

async function registerRoot(
  pool: DatabasePool,
  input: {
    readonly id: string;
    readonly scope: ScopeIds;
    readonly rootPath: string;
  },
): Promise<ProjectRootRecord | null> {
  if (
    !(await projectInScope(pool, {
      organizationId: input.scope.organizationId,
      workspaceId: input.scope.workspaceId,
      projectId: input.scope.projectId,
    }))
  ) {
    return null;
  }
  const projectId = parseUuid(input.scope.projectId);
  const existing = await pool.query<{
    id: string;
    project_id: string;
    root_path: string;
    created_at: Date;
  }>(
    `SELECT id, project_id, root_path, created_at FROM project_roots WHERE project_id = $1`,
    [projectId],
  );
  const row = existing.rows[0];
  if (row) {
    if (row.root_path !== input.rootPath) throw new DomainError("root_exists");
    return mapRoot(row);
  }
  const inserted = await pool.query<{
    id: string;
    project_id: string;
    root_path: string;
    created_at: Date;
  }>(
    `INSERT INTO project_roots (id, project_id, root_path)
     VALUES ($1, $2, $3)
     RETURNING id, project_id, root_path, created_at`,
    [parseUuid(input.id), projectId, input.rootPath],
  );
  const created = inserted.rows[0];
  if (!created) throw new DomainError("scope_not_found");
  return mapRoot(created);
}

async function createScan(
  pool: DatabasePool,
  input: {
    readonly scanRunId: string;
    readonly outboxId: string;
    readonly scope: ScopeIds;
    readonly rootId: string;
  },
): Promise<{ readonly scanRunId: string } | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string; project_id: string }>(
      `INSERT INTO scan_runs (id, project_root_id, project_id, status)
       SELECT $1, r.id, r.project_id, 'pending'
       FROM project_roots r
       JOIN projects p ON p.id = r.project_id
       JOIN workspaces w ON w.id = p.workspace_id
       WHERE r.id = $2 AND p.id = $3 AND w.id = $4 AND w.organization_id = $5
       RETURNING id, project_id`,
      [
        parseUuid(input.scanRunId),
        parseUuid(input.rootId),
        parseUuid(input.scope.projectId),
        parseUuid(input.scope.workspaceId),
        parseUuid(input.scope.organizationId),
      ],
    );
    const run = inserted.rows[0];
    if (!run) {
      await client.query("COMMIT");
      return null;
    }
    await client.query(
      `INSERT INTO outbox_events (id, ingestion_id, project_id, event_type, payload, status)
       VALUES ($1, NULL, $2, 'project.scan', $3::jsonb, 'pending')`,
      [
        parseUuid(input.outboxId),
        run.project_id,
        JSON.stringify({
          kind: "scan",
          scanRunId: run.id,
          projectId: run.project_id,
        }),
      ],
    );
    await client.query("COMMIT");
    return { scanRunId: run.id };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection may already be unusable.
    }
    throw error;
  } finally {
    client.release();
  }
}

async function getScanJob(
  pool: DatabasePool,
  scanRunId: string,
): Promise<ScanJob | null> {
  const result = await pool.query<{
    id: string;
    project_id: string;
    root_path: string;
    status: ScanJob["status"];
  }>(
    `SELECT s.id, s.project_id, s.status, r.root_path
     FROM scan_runs s
     JOIN project_roots r ON r.id = s.project_root_id
     WHERE s.id = $1`,
    [parseUuid(scanRunId)],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    scanRunId: row.id,
    projectId: row.project_id,
    rootPath: row.root_path,
    status: row.status,
  };
}

async function latestEntries(
  pool: DatabasePool,
  projectId: string,
): Promise<
  readonly { readonly path: string; readonly sha256: string | null }[]
> {
  const result = await pool.query<{
    relative_path: string;
    sha256: string | null;
  }>(
    `SELECT e.relative_path, e.sha256
     FROM snapshot_entries e
     WHERE e.snapshot_id = (
       SELECT id FROM project_snapshots
       WHERE project_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1
     )`,
    [parseUuid(projectId)],
  );
  return result.rows.map((row) => ({
    path: row.relative_path,
    sha256: row.sha256,
  }));
}

async function saveSnapshot(
  pool: DatabasePool,
  input: {
    readonly snapshotId: string;
    readonly scanRunId: string;
    readonly projectId: string;
    readonly gitCommit: string | null;
    readonly entries: readonly StoredScanEntry[];
  },
): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM project_snapshots WHERE scan_run_id = $1`,
      [parseUuid(input.scanRunId)],
    );
    const already = existing.rows[0];
    if (already) {
      await client.query("COMMIT");
      return already.id;
    }
    const run = await client.query<{ project_id: string }>(
      `SELECT project_id FROM scan_runs WHERE id = $1 FOR UPDATE`,
      [parseUuid(input.scanRunId)],
    );
    if (run.rows[0]?.project_id !== parseUuid(input.projectId)) {
      throw new DomainError("scope_not_found");
    }
    const snapshotId = parseUuid(input.snapshotId);
    await client.query(
      `INSERT INTO project_snapshots (id, scan_run_id, project_id, git_commit)
       VALUES ($1, $2, $3, $4)`,
      [
        snapshotId,
        parseUuid(input.scanRunId),
        parseUuid(input.projectId),
        input.gitCommit,
      ],
    );
    for (const entry of input.entries) {
      const sourceObjectId = await sourceFor(client, input.projectId, entry);
      await client.query(
        `INSERT INTO snapshot_entries (
           snapshot_id, relative_path, sha256, size_bytes, disposition, source_object_id
         ) VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          snapshotId,
          entry.relativePath,
          entry.sha256,
          entry.sizeBytes,
          entry.disposition,
          sourceObjectId,
        ],
      );
    }
    await client.query(
      `UPDATE scan_runs
       SET status = 'succeeded', finished_at = now(), error_code = NULL
       WHERE id = $1`,
      [parseUuid(input.scanRunId)],
    );
    await client.query("COMMIT");
    return snapshotId;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection may already be unusable.
    }
    throw error;
  } finally {
    client.release();
  }
}

async function sourceFor(
  client: { query: DatabasePool["query"] },
  projectId: string,
  entry: StoredScanEntry,
): Promise<string | null> {
  if (
    entry.disposition !== "stored" ||
    !entry.sha256 ||
    !entry.sizeBytes ||
    !entry.mediaType
  ) {
    return null;
  }
  const id = randomUUID();
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO source_objects (
       id, project_id, sha256, size_bytes, media_type, original_filename
     ) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (project_id, sha256) DO NOTHING
     RETURNING id`,
    [
      id,
      parseUuid(projectId),
      entry.sha256,
      entry.sizeBytes,
      entry.mediaType,
      entry.filename,
    ],
  );
  if (inserted.rows[0]) return inserted.rows[0].id;
  const found = await client.query<{ id: string }>(
    `SELECT id FROM source_objects WHERE project_id = $1 AND sha256 = $2`,
    [parseUuid(projectId), entry.sha256],
  );
  return found.rows[0]?.id ?? null;
}

async function failScan(
  pool: DatabasePool,
  scanRunId: string,
  errorCode: string,
): Promise<void> {
  await pool.query(
    `UPDATE scan_runs
     SET status = 'failed', error_code = $2, finished_at = now()
     WHERE id = $1 AND status IN ('pending', 'running')`,
    [parseUuid(scanRunId), errorCode],
  );
}

async function listSnapshots(
  pool: DatabasePool,
  query: ListQuery & { readonly projectId: string },
): Promise<Page<SnapshotRecord> | null> {
  if (
    !(await projectInScope(pool, {
      organizationId: query.organizationId,
      workspaceId: query.workspaceId,
      projectId: query.projectId,
    }))
  ) {
    return null;
  }
  const params: unknown[] = [parseUuid(query.projectId)];
  let cursorSql = "";
  if (query.cursor) {
    params.push(query.cursor.createdAt, query.cursor.id);
    cursorSql = `AND (s.created_at, s.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
  }
  params.push(query.limit + 1);
  const result = await pool.query<{
    id: string;
    project_id: string;
    scan_run_id: string;
    git_commit: string | null;
    created_at: Date;
  }>(
    `SELECT s.id, s.project_id, s.scan_run_id, s.git_commit, s.created_at
     FROM project_snapshots s
     WHERE s.project_id = $1
     ${cursorSql}
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT $${params.length}`,
    params,
  );
  return page(
    result.rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      scanRunId: row.scan_run_id,
      gitCommit: row.git_commit,
      createdAt: row.created_at.toISOString(),
    })),
    query.limit,
    (item) => encodeCursor(item.createdAt, item.id),
  );
}

async function listEntries(
  pool: DatabasePool,
  input: {
    readonly scope: ScopeIds;
    readonly snapshotId: string;
    readonly limit: number;
    readonly afterPath: string | null;
  },
): Promise<Page<SnapshotEntryRecord> | null> {
  const owned = await pool.query(
    `SELECT s.id
     FROM project_snapshots s
     JOIN projects p ON p.id = s.project_id
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE s.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    [
      parseUuid(input.snapshotId),
      parseUuid(input.scope.projectId),
      parseUuid(input.scope.workspaceId),
      parseUuid(input.scope.organizationId),
    ],
  );
  if (!owned.rows[0]) return null;
  const params: unknown[] = [parseUuid(input.snapshotId)];
  let afterSql = "";
  if (input.afterPath) {
    params.push(input.afterPath);
    afterSql = `AND e.relative_path > $${params.length}`;
  }
  params.push(input.limit + 1);
  const result = await pool.query<{
    relative_path: string;
    sha256: string | null;
    size_bytes: string | null;
    disposition: ScanDisposition;
  }>(
    `SELECT e.relative_path, e.sha256, e.size_bytes, e.disposition
     FROM snapshot_entries e
     WHERE e.snapshot_id = $1
     ${afterSql}
     ORDER BY e.relative_path
     LIMIT $${params.length}`,
    params,
  );
  return page(
    result.rows.map((row) => ({
      relativePath: row.relative_path,
      sha256: row.sha256,
      sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
      disposition: row.disposition,
    })),
    input.limit,
    (item) => Buffer.from(item.relativePath, "utf8").toString("base64url"),
  );
}

async function diffSnapshot(
  pool: DatabasePool,
  scope: ScopeIds,
  snapshotId: string,
): Promise<ReturnType<typeof diffManifests> | null> {
  const current = await pool.query<{
    project_id: string;
    created_at: Date;
    id: string;
  }>(
    `SELECT s.project_id, s.created_at, s.id
     FROM project_snapshots s
     JOIN projects p ON p.id = s.project_id
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE s.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    [
      parseUuid(snapshotId),
      parseUuid(scope.projectId),
      parseUuid(scope.workspaceId),
      parseUuid(scope.organizationId),
    ],
  );
  const row = current.rows[0];
  if (!row) return null;
  const previous = await pool.query<{ id: string }>(
    `SELECT id FROM project_snapshots
     WHERE project_id = $1 AND (created_at, id) < ($2::timestamptz, $3::uuid)
     ORDER BY created_at DESC, id DESC
     LIMIT 1`,
    [row.project_id, row.created_at, row.id],
  );
  const nextEntries = await entryManifest(pool, row.id);
  const previousId = previous.rows[0]?.id;
  const previousEntries = previousId
    ? await entryManifest(pool, previousId)
    : [];
  return diffManifests(previousEntries, nextEntries);
}

async function entryManifest(
  pool: DatabasePool,
  snapshotId: string,
): Promise<
  readonly { readonly path: string; readonly sha256: string | null }[]
> {
  const result = await pool.query<{
    relative_path: string;
    sha256: string | null;
  }>(
    `SELECT relative_path, sha256 FROM snapshot_entries WHERE snapshot_id = $1`,
    [snapshotId],
  );
  return result.rows.map((row) => ({
    path: row.relative_path,
    sha256: row.sha256,
  }));
}

function mapRoot(row: {
  id: string;
  project_id: string;
  root_path: string;
  created_at: Date;
}): ProjectRootRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    rootPath: row.root_path,
    createdAt: row.created_at.toISOString(),
  };
}

function page<T>(
  rows: readonly T[],
  limit: number,
  cursorFor: (item: T) => string,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items,
    nextCursor: rows.length > limit && last ? cursorFor(last) : null,
  };
}
