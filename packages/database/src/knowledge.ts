import type pg from "pg";
import {
  childId,
  DomainError,
  encodeCursor,
  knowledgeRecordId,
  parseUuid,
  type DecisionStatus,
  type EpistemicStatus,
  type ExtractionCandidate,
  type ExtractedRecord,
  type KnowledgeEntity,
  type KnowledgeLayer,
  type KnowledgeRecord,
  type KnowledgeRelation,
  type KnowledgeStore,
  type ListQuery,
  type Page,
  type ScopeIds,
} from "@universal-brain/domain";
import type { DatabasePool } from "./pool.js";

const EXTRACTOR = "v1";

interface KnowledgeSqlRow {
  id: string;
  project_id: string;
  layer: KnowledgeLayer;
  statement: string;
  subject: string | null;
  predicate: string | null;
  object_text: string | null;
  decision_status: DecisionStatus | null;
  context: string | null;
  alternatives: string | null;
  rationale: string | null;
  epistemic_status: EpistemicStatus;
  confidence: string;
  extractor_name: "rules";
  extractor_version: "v1";
  source_object_id: string;
  event_id: string;
  sha256: string;
  conflict_with: string | null;
  superseded_by: string | null;
  created_at: Date;
  entities: unknown;
  relations: unknown;
}

const RECORD_FROM = `
  FROM knowledge_records k
  JOIN source_objects o ON o.id = k.source_object_id
  JOIN projects p ON p.id = k.project_id
  JOIN workspaces w ON w.id = p.workspace_id
`;

const RECORD_COLUMNS = `
  k.id, k.project_id, k.layer, k.statement, k.subject, k.predicate, k.object_text,
  k.decision_status, k.context, k.alternatives, k.rationale, k.epistemic_status,
  k.confidence::text AS confidence, k.extractor_name, k.extractor_version,
  k.source_object_id, k.event_id, o.sha256, k.conflict_with, k.superseded_by,
  k.created_at,
  COALESCE((
    SELECT json_agg(json_build_object('name', e.name, 'kind', e.kind) ORDER BY e.name)
    FROM entities e WHERE e.knowledge_record_id = k.id
  ), '[]'::json) AS entities,
  COALESCE((
    SELECT json_agg(json_build_object(
      'fromName', r.from_name, 'toName', r.to_name, 'predicate', r.predicate
    ) ORDER BY r.predicate)
    FROM relations r WHERE r.knowledge_record_id = k.id
  ), '[]'::json) AS relations
`;

export function createKnowledgeStore(pool: DatabasePool): KnowledgeStore {
  return {
    claimExtractions: (limit) => claimExtractions(pool, limit),
    saveExtraction: (input) => saveExtraction(pool, input),
    failExtraction: (ingestionId, errorCode) =>
      failExtraction(pool, ingestionId, errorCode),
    getKnowledge: (scope, id) => getKnowledge(pool, scope, id),
    listKnowledge: (query) => listKnowledge(pool, query),
    searchKnowledge: (query) => searchKnowledge(pool, query),
    confirmKnowledge: (scope, id) => confirmKnowledge(pool, scope, id),
  };
}

async function claimExtractions(
  pool: DatabasePool,
  limit: number,
): Promise<readonly ExtractionCandidate[]> {
  const bounded = Math.min(Math.max(limit, 1), 20);
  const result = await pool.query<{
    ingestion_id: string;
    project_id: string;
    source_object_id: string;
    event_id: string;
    sha256: string;
    media_type: string;
  }>(
    `WITH due AS (
       SELECT i.id AS ingestion_id, i.project_id, i.source_object_id, i.event_id,
              o.sha256, o.media_type
       FROM ingestion_requests i
       JOIN source_objects o
         ON o.id = i.source_object_id AND o.project_id = i.project_id
       LEFT JOIN extraction_runs r
         ON r.ingestion_id = i.id AND r.extractor_version = $2
       WHERE r.id IS NULL
          OR (r.status IN ('failed', 'processing') AND r.attempts < 3)
       ORDER BY i.created_at
       LIMIT $1
       FOR UPDATE OF i SKIP LOCKED
     ),
     upserted AS (
       INSERT INTO extraction_runs (
         id, ingestion_id, project_id, source_object_id, event_id,
         extractor_name, extractor_version, status, record_count, attempts
       )
       SELECT gen_random_uuid(), d.ingestion_id, d.project_id, d.source_object_id,
              d.event_id, 'rules', $2, 'processing', 0, 0
       FROM due d
       ON CONFLICT (ingestion_id, extractor_version) DO UPDATE
       SET status = 'processing', updated_at = now()
       WHERE extraction_runs.status IN ('failed', 'processing')
         AND extraction_runs.attempts < 3
       RETURNING ingestion_id
     )
     SELECT d.ingestion_id, d.project_id, d.source_object_id, d.event_id,
            d.sha256, d.media_type
     FROM due d
     JOIN upserted u ON u.ingestion_id = d.ingestion_id`,
    [bounded, EXTRACTOR],
  );
  return result.rows.map((row) => ({
    ingestionId: row.ingestion_id,
    projectId: row.project_id,
    sourceObjectId: row.source_object_id,
    eventId: row.event_id,
    sha256: row.sha256,
    mediaType: row.media_type,
  }));
}

async function saveExtraction(
  pool: DatabasePool,
  input: {
    readonly candidate: ExtractionCandidate;
    readonly records: readonly ExtractedRecord[];
  },
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [index, extracted] of input.records.entries()) {
      const id = knowledgeRecordId(
        input.candidate.projectId,
        input.candidate.sourceObjectId,
        index,
        extracted.layer,
      );
      await client.query(
        `INSERT INTO knowledge_records (
           id, project_id, layer, statement, subject, predicate, object_text,
           decision_status, context, alternatives, rationale, epistemic_status,
           confidence, extractor_name, extractor_version, source_object_id, event_id
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'rules', 'v1', $14, $15
         )
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          parseUuid(input.candidate.projectId),
          extracted.layer,
          extracted.statement,
          extracted.subject,
          extracted.predicate,
          extracted.objectText,
          extracted.decisionStatus,
          extracted.context,
          extracted.alternatives,
          extracted.rationale,
          extracted.epistemicStatus,
          extracted.confidence,
          parseUuid(input.candidate.sourceObjectId),
          parseUuid(input.candidate.eventId),
        ],
      );
      await linkConflict(client, id);
      await insertChildren(client, id, input.candidate.projectId, extracted);
    }
    await client.query(
      `UPDATE extraction_runs
       SET status = 'extracted', record_count = $2, error_code = NULL, updated_at = now()
       WHERE ingestion_id = $1 AND extractor_version = 'v1'`,
      [parseUuid(input.candidate.ingestionId), input.records.length],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function linkConflict(client: pg.PoolClient, id: string): Promise<void> {
  await client.query(
    `UPDATE knowledge_records newer
     SET conflict_with = (
       SELECT older.id
       FROM knowledge_records older
       WHERE older.project_id = newer.project_id
         AND older.layer = 'semantic'
         AND older.subject = newer.subject
         AND older.predicate = newer.predicate
         AND older.object_text IS DISTINCT FROM newer.object_text
         AND older.superseded_by IS NULL
         AND older.id <> newer.id
       ORDER BY older.created_at, older.id
       LIMIT 1
     )
     WHERE newer.id = $1
       AND newer.layer = 'semantic'
       AND newer.conflict_with IS NULL
       AND newer.subject IS NOT NULL
       AND newer.predicate IS NOT NULL`,
    [id],
  );
}

async function insertChildren(
  client: pg.PoolClient,
  recordId: string,
  projectId: string,
  extracted: ExtractedRecord,
): Promise<void> {
  for (const entity of extracted.entities) {
    await client.query(
      `INSERT INTO entities (id, knowledge_record_id, project_id, name, kind)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (knowledge_record_id, name) DO NOTHING`,
      [
        childId(recordId, `entity|${entity.name}`),
        recordId,
        parseUuid(projectId),
        entity.name,
        entity.kind,
      ],
    );
  }
  for (const relation of extracted.relations) {
    await client.query(
      `INSERT INTO relations (
         id, knowledge_record_id, project_id, from_name, to_name, predicate
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [
        childId(
          recordId,
          `relation|${relation.fromName}|${relation.predicate}|${relation.toName}`,
        ),
        recordId,
        parseUuid(projectId),
        relation.fromName,
        relation.toName,
        relation.predicate,
      ],
    );
  }
}

async function failExtraction(
  pool: DatabasePool,
  ingestionId: string,
  errorCode: string,
): Promise<void> {
  const code = /^[a-z0-9_]{1,64}$/.test(errorCode)
    ? errorCode
    : "extract_failed";
  await pool.query(
    `UPDATE extraction_runs
     SET status = 'failed', attempts = attempts + 1, error_code = $2, updated_at = now()
     WHERE ingestion_id = $1 AND extractor_version = 'v1' AND attempts < 3`,
    [parseUuid(ingestionId), code],
  );
}

async function getKnowledge(
  pool: DatabasePool,
  scope: ScopeIds,
  id: string,
): Promise<KnowledgeRecord | null> {
  if (!(await projectVisible(pool, scope))) return null;
  const result = await pool.query<KnowledgeSqlRow>(
    `SELECT ${RECORD_COLUMNS} ${RECORD_FROM}
     WHERE k.id = $1 AND p.id = $2 AND w.id = $3 AND w.organization_id = $4`,
    scopeParams(scope, parseUuid(id)),
  );
  const row = result.rows[0];
  return row ? mapRecord(row) : null;
}

async function listKnowledge(
  pool: DatabasePool,
  query: ListQuery & {
    readonly projectId: string;
    readonly layer: KnowledgeLayer | null;
  },
): Promise<Page<KnowledgeRecord> | null> {
  if (!(await projectVisible(pool, query))) return null;
  const result = await pool.query<KnowledgeSqlRow>(
    `SELECT ${RECORD_COLUMNS} ${RECORD_FROM}
     WHERE p.id = $1 AND w.id = $2 AND w.organization_id = $3
       AND ($4::text IS NULL OR k.layer = $4)
       AND ${olderThan(5, 6)}
     ORDER BY k.created_at DESC, k.id DESC
     LIMIT $7`,
    [
      parseUuid(query.projectId),
      parseUuid(query.workspaceId),
      parseUuid(query.organizationId),
      query.layer,
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit);
}

async function searchKnowledge(
  pool: DatabasePool,
  query: ListQuery & {
    readonly projectId: string;
    readonly text: string;
    readonly layer: KnowledgeLayer | null;
  },
): Promise<Page<KnowledgeRecord> | null> {
  if (!(await projectVisible(pool, query))) return null;
  const result = await pool.query<KnowledgeSqlRow>(
    `SELECT ${RECORD_COLUMNS} ${RECORD_FROM}
     WHERE p.id = $1 AND w.id = $2 AND w.organization_id = $3
       AND k.search_vector @@ plainto_tsquery('simple', $4)
       AND ($5::text IS NULL OR k.layer = $5)
       AND ${olderThan(6, 7)}
     ORDER BY k.created_at DESC, k.id DESC
     LIMIT $8`,
    [
      parseUuid(query.projectId),
      parseUuid(query.workspaceId),
      parseUuid(query.organizationId),
      query.text,
      query.layer,
      query.cursor?.createdAt ?? null,
      query.cursor?.id ?? null,
      query.limit + 1,
    ],
  );
  return page(result.rows, query.limit);
}

async function confirmKnowledge(
  pool: DatabasePool,
  scope: ScopeIds,
  id: string,
): Promise<KnowledgeRecord | null> {
  const client = await pool.connect();
  const recordId = parseUuid(id);
  try {
    await client.query("BEGIN");
    const updated = await client.query<{
      id: string;
      conflict_with: string | null;
    }>(
      `UPDATE knowledge_records k
       SET epistemic_status = 'user_confirmed', confirmed_at = now()
       FROM projects p
       JOIN workspaces w ON w.id = p.workspace_id
       WHERE k.project_id = p.id
         AND k.id = $1
         AND p.id = $2
         AND w.id = $3
         AND w.organization_id = $4
         AND k.superseded_by IS NULL
       RETURNING k.id, k.conflict_with`,
      scopeParams(scope, recordId),
    );
    const row = updated.rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      `UPDATE knowledge_records other
       SET superseded_by = $1
       FROM projects p
       JOIN workspaces w ON w.id = p.workspace_id
       WHERE other.project_id = p.id
         AND p.id = $2
         AND w.id = $3
         AND w.organization_id = $4
         AND other.id <> $1
         AND other.superseded_by IS NULL
         AND (
           ($5::uuid IS NOT NULL AND other.id = $5::uuid)
           OR other.conflict_with = $1
         )`,
      [
        row.id,
        parseUuid(scope.projectId),
        parseUuid(scope.workspaceId),
        parseUuid(scope.organizationId),
        row.conflict_with,
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return getKnowledge(pool, scope, recordId);
}

async function projectVisible(
  pool: DatabasePool,
  scope: { organizationId: string; workspaceId: string; projectId: string },
): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1
     FROM projects p
     JOIN workspaces w ON w.id = p.workspace_id
     WHERE p.id = $1 AND w.id = $2 AND w.organization_id = $3`,
    [
      parseUuid(scope.projectId),
      parseUuid(scope.workspaceId),
      parseUuid(scope.organizationId),
    ],
  );
  return result.rows.length === 1;
}

function scopeParams(scope: ScopeIds, id: string): string[] {
  return [
    id,
    parseUuid(scope.projectId),
    parseUuid(scope.workspaceId),
    parseUuid(scope.organizationId),
  ];
}

function olderThan(timeParam: number, idParam: number): string {
  return `(CAST($${timeParam} AS timestamptz) IS NULL
    OR k.created_at < CAST($${timeParam} AS timestamptz)
    OR (k.created_at = CAST($${timeParam} AS timestamptz)
        AND k.id < CAST($${idParam} AS uuid)))`;
}

function page(
  rows: readonly KnowledgeSqlRow[],
  limit: number,
): Page<KnowledgeRecord> {
  const visible = rows.slice(0, limit);
  const last = visible[visible.length - 1];
  return {
    items: visible.map(mapRecord),
    nextCursor:
      rows.length > limit && last
        ? encodeCursor(last.created_at.toISOString(), last.id)
        : null,
  };
}

function mapRecord(row: KnowledgeSqlRow): KnowledgeRecord {
  if (row.extractor_name !== "rules" || row.extractor_version !== "v1") {
    throw new DomainError("extractor_rejected");
  }
  return {
    id: row.id,
    projectId: row.project_id,
    layer: row.layer,
    statement: row.statement,
    subject: row.subject,
    predicate: row.predicate,
    objectText: row.object_text,
    decisionStatus: row.decision_status,
    context: row.context,
    alternatives: row.alternatives,
    rationale: row.rationale,
    epistemicStatus: row.epistemic_status,
    confidence: Number(row.confidence),
    conflictWith: row.conflict_with,
    supersededBy: row.superseded_by,
    createdAt: row.created_at.toISOString(),
    citation: {
      sourceObjectId: row.source_object_id,
      eventId: row.event_id,
      sha256: row.sha256,
      extractorName: "rules",
      extractorVersion: "v1",
    },
    entities: asEntities(row.entities),
    relations: asRelations(row.relations),
  };
}

function asEntities(value: unknown): KnowledgeEntity[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { name?: unknown; kind?: unknown };
    if (typeof row.name !== "string" || typeof row.kind !== "string") return [];
    return [{ name: row.name, kind: row.kind }];
  });
}

function asRelations(value: unknown): KnowledgeRelation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as {
      fromName?: unknown;
      toName?: unknown;
      predicate?: unknown;
    };
    if (
      typeof row.fromName !== "string" ||
      typeof row.toName !== "string" ||
      typeof row.predicate !== "string"
    ) {
      return [];
    }
    return [
      { fromName: row.fromName, toName: row.toName, predicate: row.predicate },
    ];
  });
}
