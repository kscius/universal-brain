import type pg from "pg";
import {
  DomainError,
  encodeCursor,
  isApiScope,
  isAuditAction,
  parseUuid,
  type ApiKeyRecord,
  type ApiScope,
  type AuditAction,
  type AuditEvent,
  type Page,
  type Principal,
  type SessionEventRecord,
  type SessionScope,
} from "@universal-brain/domain";
import type { DatabasePool } from "./pool.js";

interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    queryText: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

export async function createApiKey(
  db: DatabasePool,
  input: {
    id: string;
    organizationId: string;
    name: string;
    keyHash: string;
    scopes: readonly ApiScope[];
  },
): Promise<ApiKeyRecord> {
  const result = await db.query<{ id: string; created_at: Date }>(
    `INSERT INTO api_keys (id, organization_id, name, key_hash, scopes)
     SELECT $1, o.id, $3, $4, $5::text[]
     FROM organizations o
     WHERE o.id = $2
     RETURNING id, created_at`,
    [
      parseUuid(input.id),
      parseUuid(input.organizationId),
      input.name,
      input.keyHash,
      [...input.scopes],
    ],
  );
  const row = result.rows[0];
  if (!row) throw new DomainError("scope_not_found");
  return {
    id: row.id,
    organizationId: parseUuid(input.organizationId),
    name: input.name,
    scopes: input.scopes,
    createdAt: row.created_at.toISOString(),
    revokedAt: null,
  };
}

export async function findActiveKeyByHash(
  db: Queryable,
  keyHash: string,
): Promise<Principal | null> {
  const result = await db.query<{
    id: string;
    organization_id: string;
    scopes: string[];
  }>(
    `SELECT id, organization_id, scopes
     FROM api_keys
     WHERE key_hash = $1 AND revoked_at IS NULL`,
    [keyHash],
  );
  const row = result.rows[0];
  if (!row) return null;
  const scopes = row.scopes.filter(isApiScope);
  if (scopes.length !== row.scopes.length || scopes.length === 0) return null;
  return {
    keyId: row.id,
    organizationId: row.organization_id,
    scopes,
  };
}

export async function revokeApiKey(
  db: Queryable,
  organizationId: string,
  keyId: string,
): Promise<boolean> {
  const result = await db.query(
    `UPDATE api_keys
     SET revoked_at = now()
     WHERE id = $1 AND organization_id = $2 AND revoked_at IS NULL`,
    [parseUuid(keyId), parseUuid(organizationId)],
  );
  return result.rowCount === 1;
}

export async function appendAudit(
  db: Queryable,
  input: {
    id: string;
    organizationId: string;
    actorKeyId: string | null;
    action: AuditAction;
    targetId: string | null;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_events (id, organization_id, actor_key_id, action, target_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      parseUuid(input.id),
      parseUuid(input.organizationId),
      input.actorKeyId === null ? null : parseUuid(input.actorKeyId),
      input.action,
      input.targetId === null ? null : parseUuid(input.targetId),
    ],
  );
}

export async function listAudit(
  db: Queryable,
  query: {
    organizationId: string;
    limit: number;
    cursor: { createdAt: string; id: string } | null;
  },
): Promise<Page<AuditEvent>> {
  const result = await db.query<{
    id: string;
    organization_id: string;
    actor_key_id: string | null;
    action: string;
    target_id: string | null;
    created_at: Date;
  }>(
    `SELECT id, organization_id, actor_key_id, action, target_id, created_at
     FROM audit_events
     WHERE organization_id = $1
       AND ($2::timestamptz IS NULL
            OR (created_at, id) < ($2::timestamptz, $3::uuid))
     ORDER BY created_at DESC, id DESC
     LIMIT $4`,
    [
      parseUuid(query.organizationId),
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  const visible = result.rows.slice(0, query.limit);
  const last = visible[visible.length - 1];
  return {
    items: visible.map(mapAudit),
    nextCursor:
      result.rows.length > query.limit && last
        ? encodeCursor(last.created_at.toISOString(), last.id)
        : null,
  };
}

export async function rotateApiKey(
  pool: DatabasePool,
  input: {
    organizationId: string;
    keyId: string;
    replacementId: string;
    replacementHash: string;
    actorKeyId: string;
    auditId: string;
  },
): Promise<{
  readonly id: string;
  readonly name: string;
  readonly scopes: readonly ApiScope[];
} | null> {
  const organizationId = parseUuid(input.organizationId);
  const keyId = parseUuid(input.keyId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const revoked = await client.query<{ name: string; scopes: string[] }>(
      `UPDATE api_keys
       SET revoked_at = now()
       WHERE id = $1 AND organization_id = $2 AND revoked_at IS NULL
       RETURNING name, scopes`,
      [keyId, organizationId],
    );
    if (revoked.rowCount !== 1) {
      await client.query("ROLLBACK");
      return null;
    }
    const current = revoked.rows[0];
    if (!current) {
      await client.query("ROLLBACK");
      return null;
    }
    const inserted = await client.query<{ name: string; scopes: string[] }>(
      `INSERT INTO api_keys (id, organization_id, name, key_hash, scopes)
       VALUES ($1, $2, $3, $4, $5::text[])
       RETURNING name, scopes`,
      [
        parseUuid(input.replacementId),
        organizationId,
        current.name,
        input.replacementHash,
        current.scopes,
      ],
    );
    const replacement = inserted.rows[0];
    if (!replacement) {
      await client.query("ROLLBACK");
      throw new DomainError("row_missing");
    }
    await client.query(
      `INSERT INTO audit_events (id, organization_id, actor_key_id, action, target_id)
       VALUES ($1, $2, $3, 'key.rotated', $4)`,
      [
        parseUuid(input.auditId),
        organizationId,
        parseUuid(input.actorKeyId),
        keyId,
      ],
    );
    const scopes = replacement.scopes.filter(isApiScope);
    if (scopes.length !== replacement.scopes.length || scopes.length === 0) {
      await client.query("ROLLBACK");
      throw new DomainError("scope_rejected");
    }
    await client.query("COMMIT");
    return {
      id: parseUuid(input.replacementId),
      name: replacement.name,
      scopes,
    };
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

function mapAudit(row: {
  id: string;
  organization_id: string;
  actor_key_id: string | null;
  action: string;
  target_id: string | null;
  created_at: Date;
}): AuditEvent {
  if (!isAuditAction(row.action))
    throw new DomainError("audit_action_rejected");
  return {
    id: row.id,
    organizationId: row.organization_id,
    actorKeyId: row.actor_key_id,
    action: row.action,
    targetId: row.target_id,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listSessionEvents(
  db: Queryable,
  scope: SessionScope,
): Promise<{
  readonly events: readonly SessionEventRecord[];
  readonly truncated: boolean;
} | null> {
  const visible = await db.query(
    `SELECT 1
     FROM sessions s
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
  if (visible.rows.length !== 1) return null;
  const result = await db.query<{
    id: string;
    kind: string;
    position: number;
    created_at: Date;
    sha256: string;
    media_type: string;
    size_bytes: string | number;
    original_filename: string | null;
    provider: string;
    agent_name: string;
    external_id: string | null;
  }>(
    `SELECT e.id, e.kind, e.position, e.created_at,
            o.sha256, o.media_type, o.size_bytes, o.original_filename,
            a.provider, a.name AS agent_name, s.external_id
     FROM events e
     JOIN source_objects o ON o.id = e.source_object_id
     JOIN sessions s ON s.id = e.session_id
     JOIN agents a ON a.id = s.agent_id
     WHERE e.session_id = $1
     ORDER BY e.position ASC
     LIMIT 201`,
    [parseUuid(scope.sessionId)],
  );
  return {
    truncated: result.rows.length > 200,
    events: result.rows.slice(0, 200).map((row) => ({
      id: row.id,
      kind: row.kind,
      position: row.position,
      createdAt: row.created_at.toISOString(),
      sha256: row.sha256,
      mediaType: row.media_type,
      sizeBytes: Number(row.size_bytes),
      filename: row.original_filename,
      provider: row.provider,
      agentName: row.agent_name,
      externalSessionId: row.external_id,
    })),
  };
}
