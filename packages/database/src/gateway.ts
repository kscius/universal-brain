import type pg from "pg";
import {
  DomainError,
  isApiScope,
  parseUuid,
  type ApiKeyRecord,
  type ApiScope,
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
