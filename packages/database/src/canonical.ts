import { randomUUID } from "node:crypto";
import type pg from "pg";
import {
  DomainError,
  encodeCursor,
  parseOutboxPayload,
  parseUuid,
  type AgentRecord,
  type CanonicalStore,
  type ClaimedOutbox,
  type IngestionRow,
  type IngestionWork,
  type ListQuery,
  type NewIngestion,
  type OrganizationRecord,
  type OutboxPayload,
  type OutboxStatus,
  type Page,
  type ProjectRecord,
  type ScopeIds,
  type SessionRecord,
  type SessionScope,
  type SourceObjectRecord,
  type WorkspaceRecord,
} from "@universal-brain/domain";
import type { DatabasePool } from "./pool.js";
import {
  appendAudit,
  createApiKey,
  findActiveKeyByHash,
  listAudit,
  listSessionEvents,
  revokeApiKey,
  rotateApiKey,
} from "./gateway.js";

const SOURCE_RECEIVED = "source.received";

interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    queryText: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

interface StampRow {
  id: string;
  created_at: Date;
}

interface IngestionSqlRow {
  id: string;
  project_id: string;
  session_id: string;
  idempotency_key: string;
  request_sha256: string;
  status: string;
  source_object_id: string;
  event_id: string;
  sha256: string;
  outbox_status: string;
  attempts: number;
}

export function createCanonicalStore(pool: DatabasePool): CanonicalStore {
  return {
    createOrganization: (input) => createOrganization(pool, input),
    createWorkspace: (input) => createWorkspace(pool, input),
    createProject: (input) => createProject(pool, input),
    listProjects: (query) => listProjects(pool, query),
    createAgent: (input) => createAgent(pool, input),
    listAgents: (query) => listAgents(pool, query),
    createSession: (input) => createSession(pool, input),
    listSessions: (query) => listSessions(pool, query),
    getIngestion: (scope, ingestionId) =>
      getIngestion(pool, scope, ingestionId),
    listSourceObjects: (query) => listSourceObjects(pool, query),
    getSourceObject: (scope, sourceObjectId) =>
      getSourceObject(pool, scope, sourceObjectId),
    claimOutbox: (limit) => claimOutbox(pool, limit),
    markOutboxDispatched: (id) => markOutbox(pool, id, "dispatched"),
    markOutboxPending: (id) => markOutbox(pool, id, "pending"),
    markOutboxDead: (id) => markOutbox(pool, id, "dead"),
    withWork: (run) => withWork(pool, run),
    createApiKey: (input) => createApiKey(pool, input),
    findActiveKeyByHash: (keyHash) => findActiveKeyByHash(pool, keyHash),
    revokeApiKey: (organizationId, keyId) =>
      revokeApiKey(pool, organizationId, keyId),
    appendAudit: (input) => appendAudit(pool, input),
    listAudit: (query) => listAudit(pool, query),
    rotateApiKey: (input) => rotateApiKey(pool, input),
    listSessionEvents: (scope) => listSessionEvents(pool, scope),
  };
}

async function withWork<T>(
  pool: DatabasePool,
  run: (work: IngestionWork) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await run(createWork(client));
    await client.query("COMMIT");
    return value;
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

function createWork(client: Queryable): IngestionWork {
  return {
    async lockIngestion(projectId, idempotencyKey, contentSha256) {
      await client.query(
        "SELECT pg_advisory_xact_lock(8142019, hashtext($1))",
        [`${parseUuid(projectId)}:idem:${idempotencyKey}`],
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(8142018, hashtext($1))",
        [`${parseUuid(projectId)}:sha:${contentSha256}`],
      );
    },
    sessionInScope: (scope) => sessionInScope(client, scope),
    findIngestion: (projectId, idempotencyKey) =>
      findIngestion(client, projectId, idempotencyKey),
    insertIngestion: (input) => insertIngestion(client, input),
    isHashReferenced: (projectId, sha256) =>
      isHashReferenced(client, projectId, sha256),
  };
}

async function createOrganization(
  db: Queryable,
  input: { id: string; name: string },
): Promise<OrganizationRecord> {
  const result = await db.query<StampRow & { name: string }>(
    `INSERT INTO organizations (id, name)
     VALUES ($1, $2)
     RETURNING id, name, created_at`,
    [parseUuid(input.id), input.name],
  );
  const row = requiredRow(result.rows[0]);
  return { id: row.id, name: row.name, createdAt: iso(row.created_at) };
}

async function createWorkspace(
  db: Queryable,
  input: { id: string; organizationId: string; name: string },
): Promise<WorkspaceRecord | null> {
  const result = await db.query<
    StampRow & { organization_id: string; name: string }
  >(
    `INSERT INTO workspaces (id, organization_id, name)
     SELECT $1, id, $3 FROM organizations WHERE id = $2
     RETURNING id, organization_id, name, created_at`,
    [parseUuid(input.id), parseUuid(input.organizationId), input.name],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    name: row.name,
    createdAt: iso(row.created_at),
  };
}

async function createProject(
  db: Queryable,
  input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    name: string;
  },
): Promise<ProjectRecord | null> {
  const result = await db.query<
    StampRow & { workspace_id: string; name: string }
  >(
    `INSERT INTO projects (id, workspace_id, name)
     SELECT $1, w.id, $4
     FROM workspaces w
     WHERE w.id = $2 AND w.organization_id = $3
     RETURNING id, workspace_id, name, created_at`,
    [
      parseUuid(input.id),
      parseUuid(input.workspaceId),
      parseUuid(input.organizationId),
      input.name,
    ],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    createdAt: iso(row.created_at),
  };
}

async function listProjects(
  db: Queryable,
  query: ListQuery,
): Promise<Page<ProjectRecord> | null> {
  const visible = await db.query(
    "SELECT 1 FROM workspaces WHERE id = $1 AND organization_id = $2",
    [parseUuid(query.workspaceId), parseUuid(query.organizationId)],
  );
  if (visible.rows.length === 0) return null;
  const result = await db.query<
    StampRow & { workspace_id: string; name: string }
  >(
    `SELECT p.id, p.workspace_id, p.name, p.created_at
     FROM projects p
     WHERE p.workspace_id = $1
       AND ${olderThan("p", 2, 3)}
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT $4`,
    [
      parseUuid(query.workspaceId),
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit, (row) => ({
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    createdAt: iso(row.created_at),
  }));
}

async function createAgent(
  db: Queryable,
  input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    projectId: string;
    name: string;
    provider: string;
  },
): Promise<AgentRecord | null> {
  const result = await db.query<
    StampRow & { project_id: string; name: string; provider: string }
  >(
    `INSERT INTO agents (id, project_id, name, provider)
     SELECT $1, p.id, $5, $6
     FROM projects p
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.id = $2 AND w.id = $3 AND w.organization_id = $4
     RETURNING id, project_id, name, provider, created_at`,
    [
      parseUuid(input.id),
      parseUuid(input.projectId),
      parseUuid(input.workspaceId),
      parseUuid(input.organizationId),
      input.name,
      input.provider,
    ],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    provider: row.provider,
    createdAt: iso(row.created_at),
  };
}

async function listAgents(
  db: Queryable,
  query: ListQuery & { projectId: string },
): Promise<Page<AgentRecord> | null> {
  const visible = await projectVisible(db, query);
  if (!visible) return null;
  const result = await db.query<
    StampRow & { project_id: string; name: string; provider: string }
  >(
    `SELECT a.id, a.project_id, a.name, a.provider, a.created_at
     FROM agents a
     WHERE a.project_id = $1
       AND ${olderThan("a", 2, 3)}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT $4`,
    [
      parseUuid(query.projectId),
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit, (row) => ({
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    provider: row.provider,
    createdAt: iso(row.created_at),
  }));
}

async function createSession(
  db: Queryable,
  input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    projectId: string;
    agentId: string;
    externalId: string | null;
  },
): Promise<SessionRecord | null> {
  const result = await db.query<
    StampRow & {
      project_id: string;
      agent_id: string;
      external_id: string | null;
    }
  >(
    `INSERT INTO sessions (id, project_id, agent_id, external_id)
     SELECT $1, p.id, a.id, $6
     FROM projects p
     JOIN workspaces w ON w.id = p.workspace_id
     JOIN agents a ON a.id = $2 AND a.project_id = p.id
     WHERE p.id = $3 AND w.id = $4 AND w.organization_id = $5
     RETURNING id, project_id, agent_id, external_id, created_at`,
    [
      parseUuid(input.id),
      parseUuid(input.agentId),
      parseUuid(input.projectId),
      parseUuid(input.workspaceId),
      parseUuid(input.organizationId),
      input.externalId,
    ],
  );
  const row = result.rows[0];
  if (!row) return null;
  return mapSession(row);
}

async function listSessions(
  db: Queryable,
  query: ListQuery & { projectId: string },
): Promise<Page<SessionRecord> | null> {
  const visible = await projectVisible(db, query);
  if (!visible) return null;
  const result = await db.query<
    StampRow & {
      project_id: string;
      agent_id: string;
      external_id: string | null;
    }
  >(
    `SELECT s.id, s.project_id, s.agent_id, s.external_id, s.created_at
     FROM sessions s
     WHERE s.project_id = $1
       AND ${olderThan("s", 2, 3)}
     ORDER BY s.created_at DESC, s.id DESC
     LIMIT $4`,
    [
      parseUuid(query.projectId),
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit, mapSession);
}

async function sessionInScope(
  db: Queryable,
  scope: SessionScope,
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1
     FROM sessions s
     JOIN agents a ON a.id = s.agent_id AND a.project_id = s.project_id
     JOIN projects p ON p.id = s.project_id
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE s.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    [
      parseUuid(scope.sessionId),
      parseUuid(scope.projectId),
      parseUuid(scope.workspaceId),
      parseUuid(scope.organizationId),
    ],
  );
  return result.rows.length === 1;
}

async function findIngestion(
  db: Queryable,
  projectId: string,
  idempotencyKey: string,
): Promise<IngestionRow | null> {
  const result = await db.query<IngestionSqlRow>(
    `${ingestionSelect()} WHERE i.project_id = $1 AND i.idempotency_key = $2`,
    [parseUuid(projectId), idempotencyKey],
  );
  const row = result.rows[0];
  return row ? mapIngestion(row) : null;
}

async function getIngestion(
  db: Queryable,
  scope: ScopeIds,
  ingestionId: string,
): Promise<IngestionRow | null> {
  const result = await db.query<IngestionSqlRow>(
    `${ingestionSelect()}
     JOIN projects p ON p.id = i.project_id
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE i.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    [
      parseUuid(ingestionId),
      parseUuid(scope.projectId),
      parseUuid(scope.workspaceId),
      parseUuid(scope.organizationId),
    ],
  );
  const row = result.rows[0];
  return row ? mapIngestion(row) : null;
}

async function insertIngestion(
  db: Queryable,
  input: NewIngestion,
): Promise<IngestionRow> {
  await db.query("SELECT pg_advisory_xact_lock(8142017, hashtext($1))", [
    parseUuid(input.sessionId),
  ]);
  const sourceId = randomUUID();
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO source_objects (
       id, project_id, sha256, size_bytes, media_type, original_filename
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (project_id, sha256) DO NOTHING
     RETURNING id`,
    [
      sourceId,
      parseUuid(input.projectId),
      input.sha256,
      input.sizeBytes,
      input.mediaType,
      input.filename,
    ],
  );
  const sourceObjectId =
    inserted.rows[0]?.id ?? (await existingSourceId(db, input));
  const position = await db.query<{ position: number }>(
    `SELECT COALESCE(MAX(position), 0) + 1 AS position
     FROM events WHERE session_id = $1`,
    [parseUuid(input.sessionId)],
  );
  const eventId = randomUUID();
  const ingestionId = randomUUID();
  const outboxId = randomUUID();
  const nextPosition = position.rows[0]?.position;
  if (!nextPosition) throw new DomainError("event_position_missing");
  await db.query(
    `INSERT INTO events (id, session_id, project_id, source_object_id, kind, position)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      eventId,
      parseUuid(input.sessionId),
      parseUuid(input.projectId),
      sourceObjectId,
      SOURCE_RECEIVED,
      nextPosition,
    ],
  );
  await db.query(
    `INSERT INTO ingestion_requests (
       id, project_id, session_id, idempotency_key, request_sha256, status,
       source_object_id, event_id
     )
     VALUES ($1, $2, $3, $4, $5, 'queued', $6, $7)`,
    [
      ingestionId,
      parseUuid(input.projectId),
      parseUuid(input.sessionId),
      input.idempotencyKey,
      input.requestSha256,
      sourceObjectId,
      eventId,
    ],
  );
  const payload: OutboxPayload = {
    kind: "ingestion",
    ingestionId,
    projectId: parseUuid(input.projectId),
    sourceObjectId,
    sha256: input.sha256,
    eventId,
  };
  await db.query(
    `INSERT INTO outbox_events (id, ingestion_id, project_id, event_type, payload, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'pending')`,
    [
      outboxId,
      ingestionId,
      payload.projectId,
      SOURCE_RECEIVED,
      JSON.stringify(payload),
    ],
  );
  const stored = await findIngestion(db, input.projectId, input.idempotencyKey);
  if (!stored) throw new DomainError("ingestion_missing");
  return stored;
}

async function existingSourceId(
  db: Queryable,
  input: NewIngestion,
): Promise<string> {
  const result = await db.query<{ id: string }>(
    "SELECT id FROM source_objects WHERE project_id = $1 AND sha256 = $2",
    [parseUuid(input.projectId), input.sha256],
  );
  const id = result.rows[0]?.id;
  if (!id) throw new DomainError("source_object_missing");
  return id;
}

async function isHashReferenced(
  db: Queryable,
  projectId: string,
  sha256: string,
): Promise<boolean> {
  const result = await db.query(
    "SELECT 1 FROM source_objects WHERE project_id = $1 AND sha256 = $2",
    [parseUuid(projectId), sha256],
  );
  return result.rows.length === 1;
}

async function listSourceObjects(
  db: Queryable,
  query: ListQuery & { projectId: string },
): Promise<Page<SourceObjectRecord> | null> {
  if (!(await projectVisible(db, query))) return null;
  const result = await db.query<SourceSqlRow>(
    `SELECT o.id, o.project_id, o.sha256, o.size_bytes, o.media_type,
            o.original_filename, o.created_at
     FROM source_objects o
     WHERE o.project_id = $1
       AND ${olderThan("o", 2, 3)}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $4`,
    [
      parseUuid(query.projectId),
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit, mapSource);
}

async function getSourceObject(
  db: Queryable,
  scope: ScopeIds,
  sourceObjectId: string,
): Promise<SourceObjectRecord | null> {
  const result = await db.query<SourceSqlRow>(
    `SELECT o.id, o.project_id, o.sha256, o.size_bytes, o.media_type,
            o.original_filename, o.created_at
     FROM source_objects o
     JOIN projects p ON p.id = o.project_id
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE o.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    [
      parseUuid(sourceObjectId),
      parseUuid(scope.projectId),
      parseUuid(scope.workspaceId),
      parseUuid(scope.organizationId),
    ],
  );
  const row = result.rows[0];
  return row ? mapSource(row) : null;
}

async function claimOutbox(
  pool: DatabasePool,
  limit: number,
): Promise<readonly ClaimedOutbox[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{
      id: string;
      event_type: string;
      payload: unknown;
      attempts: number;
    }>(
      `WITH picked AS (
         SELECT id
         FROM outbox_events
         WHERE status = 'pending'
            OR (status = 'claimed' AND claimed_at < now() - interval '30 seconds')
         ORDER BY created_at
         FOR UPDATE SKIP LOCKED
         LIMIT $1
       )
       UPDATE outbox_events AS outbox
       SET status = 'claimed',
           attempts = outbox.attempts + 1,
           claimed_at = now()
       FROM picked
       WHERE outbox.id = picked.id
       RETURNING outbox.id, outbox.event_type, outbox.payload, outbox.attempts`,
      [limit],
    );
    const claimed: ClaimedOutbox[] = [];
    for (const row of result.rows) {
      try {
        claimed.push({
          id: row.id,
          type: row.event_type,
          attempts: row.attempts,
          payload: readPayload(row.payload),
        });
      } catch {
        await client.query(
          "UPDATE outbox_events SET status = 'dead', claimed_at = NULL WHERE id = $1",
          [row.id],
        );
      }
    }
    await client.query("COMMIT");
    return claimed;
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

async function markOutbox(
  pool: DatabasePool,
  id: string,
  status: "dispatched" | "pending" | "dead",
): Promise<void> {
  await pool.query(
    `UPDATE outbox_events
     SET status = $2, claimed_at = NULL
     WHERE id = $1 AND status = 'claimed'`,
    [parseUuid(id), status],
  );
}

async function projectVisible(
  db: Queryable,
  query: { organizationId: string; workspaceId: string; projectId: string },
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1
     FROM projects p
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.id = $1 AND w.id = $2 AND w.organization_id = $3`,
    [
      parseUuid(query.projectId),
      parseUuid(query.workspaceId),
      parseUuid(query.organizationId),
    ],
  );
  return result.rows.length === 1;
}

function ingestionSelect(): string {
  return `SELECT i.id, i.project_id, i.session_id, i.idempotency_key, i.request_sha256,
            i.status, i.source_object_id, i.event_id, o.sha256,
            b.status AS outbox_status, b.attempts
     FROM ingestion_requests i
     JOIN source_objects o ON o.id = i.source_object_id
     JOIN outbox_events b ON b.ingestion_id = i.id`;
}

function mapIngestion(row: IngestionSqlRow): IngestionRow {
  if (row.status !== "queued")
    throw new DomainError("ingestion_status_rejected");
  return {
    id: row.id,
    projectId: row.project_id,
    sessionId: row.session_id,
    idempotencyKey: row.idempotency_key,
    requestSha256: row.request_sha256,
    status: "queued",
    sourceObjectId: row.source_object_id,
    eventId: row.event_id,
    sha256: row.sha256,
    outboxStatus: outboxStatus(row.outbox_status),
    attempts: row.attempts,
  };
}

function outboxStatus(value: string): OutboxStatus {
  if (
    value === "pending" ||
    value === "claimed" ||
    value === "dispatched" ||
    value === "dead"
  ) {
    return value;
  }
  throw new DomainError("outbox_status_rejected");
}

function readPayload(value: unknown): OutboxPayload {
  return parseOutboxPayload(value);
}

interface SourceSqlRow extends StampRow {
  project_id: string;
  sha256: string;
  size_bytes: string | number;
  media_type: string;
  original_filename: string | null;
}

function mapSource(row: SourceSqlRow): SourceObjectRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    sha256: row.sha256,
    sizeBytes: Number(row.size_bytes),
    mediaType: row.media_type,
    filename: row.original_filename,
    createdAt: iso(row.created_at),
  };
}

function mapSession(
  row: StampRow & {
    project_id: string;
    agent_id: string;
    external_id: string | null;
  },
): SessionRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    agentId: row.agent_id,
    externalId: row.external_id,
    createdAt: iso(row.created_at),
  };
}

function page<T extends StampRow, R>(
  rows: readonly T[],
  limit: number,
  map: (row: T) => R,
): Page<R> {
  const visible = rows.slice(0, limit);
  const last = visible[visible.length - 1];
  return {
    items: visible.map(map),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(iso(last.created_at), last.id)
        : null,
  };
}

export async function countOpenOutbox(pool: pg.Pool): Promise<number> {
  return countOutbox(pool, ["pending", "claimed"]);
}

export async function countDeadOutbox(pool: pg.Pool): Promise<number> {
  return countOutbox(pool, ["dead"]);
}

async function countOutbox(
  pool: pg.Pool,
  statuses: readonly string[],
): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count
     FROM outbox_events
     WHERE status = ANY($1::text[])`,
    [statuses],
  );
  const count = Number(result.rows[0]?.count ?? "0");
  return Number.isSafeInteger(count) ? count : 0;
}

function olderThan(
  alias: "p" | "s" | "o" | "a",
  timeParam: number,
  idParam: number,
): string {
  return `(CAST($${timeParam} AS timestamptz) IS NULL
    OR ${alias}.created_at < CAST($${timeParam} AS timestamptz)
    OR (${alias}.created_at = CAST($${timeParam} AS timestamptz)
        AND ${alias}.id < CAST($${idParam} AS uuid)))`;
}

function iso(value: Date): string {
  return value.toISOString();
}

function requiredRow<T>(row: T | undefined): T {
  if (!row) throw new DomainError("row_missing");
  return row;
}
