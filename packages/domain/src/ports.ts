import type { AuditAction } from "./access.js";

export type OutboxStatus = "pending" | "claimed" | "dispatched" | "dead";

export interface OrganizationRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface WorkspaceRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface ProjectRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly createdAt: string;
}

export interface AgentRecord {
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly provider: string;
  readonly createdAt: string;
}

export interface SessionRecord {
  readonly id: string;
  readonly projectId: string;
  readonly agentId: string;
  readonly externalId: string | null;
  readonly createdAt: string;
}

export type ApiScope = "admin" | "ingest" | "read";

export interface Principal {
  readonly keyId: string;
  readonly organizationId: string;
  readonly scopes: readonly ApiScope[];
}

export interface ApiKeyRecord {
  readonly id: string;
  readonly organizationId: string;
  readonly name: string;
  readonly scopes: readonly ApiScope[];
  readonly createdAt: string;
  readonly revokedAt: string | null;
}

export interface AuditEvent {
  readonly id: string;
  readonly organizationId: string;
  readonly actorKeyId: string | null;
  readonly action: AuditAction;
  readonly targetId: string | null;
  readonly createdAt: string;
}

export interface SessionEventRecord {
  readonly id: string;
  readonly kind: string;
  readonly position: number;
  readonly createdAt: string;
  readonly sha256: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
  readonly filename: string | null;
  readonly provider: string;
  readonly agentName: string;
  readonly externalSessionId: string | null;
}

export interface SourceObjectRecord {
  readonly id: string;
  readonly projectId: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly mediaType: string;
  readonly filename: string | null;
  readonly createdAt: string;
}

export interface IngestionRow {
  readonly id: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
  readonly requestSha256: string;
  readonly status: "queued";
  readonly sourceObjectId: string;
  readonly eventId: string;
  readonly sha256: string;
  readonly outboxStatus: OutboxStatus;
  readonly attempts: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface ScopeIds {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
}

export interface SessionScope extends ScopeIds {
  readonly sessionId: string;
}

export interface NewIngestion extends SessionScope {
  readonly idempotencyKey: string;
  readonly requestSha256: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly mediaType: string;
  readonly filename: string | null;
}

export interface IngestionOutboxPayload {
  readonly kind: "ingestion";
  readonly ingestionId: string;
  readonly projectId: string;
  readonly sourceObjectId: string;
  readonly sha256: string;
  readonly eventId: string;
}

export interface ScanOutboxPayload {
  readonly kind: "scan";
  readonly scanRunId: string;
  readonly projectId: string;
}

export type OutboxPayload = IngestionOutboxPayload | ScanOutboxPayload;

export interface ClaimedOutbox {
  readonly id: string;
  readonly type: string;
  readonly attempts: number;
  readonly payload: OutboxPayload;
}

export interface ListQuery {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId?: string;
  readonly limit: number;
  readonly cursor: { readonly createdAt: string; readonly id: string } | null;
}

export interface StoredObject {
  readonly sha256: string;
  readonly size: number;
  readonly created: boolean;
}

export interface ObjectStore {
  put(bytes: Uint8Array): Promise<StoredObject>;
  read(sha256: string): Promise<Uint8Array>;
  remove(sha256: string): Promise<void>;
}

export interface IngestionWork {
  lockIngestion(
    projectId: string,
    idempotencyKey: string,
    contentSha256: string,
  ): Promise<void>;
  sessionInScope(scope: SessionScope): Promise<boolean>;
  findIngestion(
    projectId: string,
    idempotencyKey: string,
  ): Promise<IngestionRow | null>;
  insertIngestion(input: NewIngestion): Promise<IngestionRow>;
  isHashReferenced(projectId: string, sha256: string): Promise<boolean>;
}

export interface IngestionStore {
  withWork<T>(run: (work: IngestionWork) => Promise<T>): Promise<T>;
}

export interface CatalogStore {
  createOrganization(input: {
    id: string;
    name: string;
  }): Promise<OrganizationRecord>;
  createWorkspace(input: {
    id: string;
    organizationId: string;
    name: string;
  }): Promise<WorkspaceRecord | null>;
  createProject(input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    name: string;
  }): Promise<ProjectRecord | null>;
  listProjects(query: ListQuery): Promise<Page<ProjectRecord> | null>;
  createAgent(input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    projectId: string;
    name: string;
    provider: string;
  }): Promise<AgentRecord | null>;
  listAgents(
    query: ListQuery & { readonly projectId: string },
  ): Promise<Page<AgentRecord> | null>;
  createSession(input: {
    id: string;
    organizationId: string;
    workspaceId: string;
    projectId: string;
    agentId: string;
    externalId: string | null;
  }): Promise<SessionRecord | null>;
  listSessions(
    query: ListQuery & { readonly projectId: string },
  ): Promise<Page<SessionRecord> | null>;
  getIngestion(
    scope: ScopeIds,
    ingestionId: string,
  ): Promise<IngestionRow | null>;
  listSourceObjects(
    query: ListQuery & { readonly projectId: string },
  ): Promise<Page<SourceObjectRecord> | null>;
  getSourceObject(
    scope: ScopeIds,
    sourceObjectId: string,
  ): Promise<SourceObjectRecord | null>;
  claimOutbox(limit: number): Promise<readonly ClaimedOutbox[]>;
  markOutboxDispatched(id: string): Promise<void>;
  markOutboxPending(id: string): Promise<void>;
  markOutboxDead(id: string): Promise<void>;
  createApiKey(input: {
    id: string;
    organizationId: string;
    name: string;
    keyHash: string;
    scopes: readonly ApiScope[];
  }): Promise<ApiKeyRecord>;
  findActiveKeyByHash(keyHash: string): Promise<Principal | null>;
  revokeApiKey(organizationId: string, keyId: string): Promise<boolean>;
  appendAudit(input: {
    readonly id: string;
    readonly organizationId: string;
    readonly actorKeyId: string | null;
    readonly action: AuditAction;
    readonly targetId: string | null;
  }): Promise<void>;
  listAudit(query: {
    readonly organizationId: string;
    readonly limit: number;
    readonly cursor: { readonly createdAt: string; readonly id: string } | null;
  }): Promise<Page<AuditEvent>>;
  rotateApiKey(input: {
    readonly organizationId: string;
    readonly keyId: string;
    readonly replacementId: string;
    readonly replacementHash: string;
    readonly actorKeyId: string;
    readonly auditId: string;
  }): Promise<{
    readonly id: string;
    readonly name: string;
    readonly scopes: readonly ApiScope[];
  } | null>;
  listSessionEvents(scope: SessionScope): Promise<{
    readonly events: readonly SessionEventRecord[];
    readonly truncated: boolean;
  } | null>;
}

export interface CanonicalStore extends CatalogStore, IngestionStore {}

export type KnowledgeLayer =
  | "episodic"
  | "project"
  | "decision"
  | "architectural"
  | "semantic"
  | "procedural";

export type EpistemicStatus =
  "observed" | "extracted" | "inferred" | "user_confirmed";

export type DecisionStatus = "proposed" | "accepted" | "superseded";

export interface KnowledgeEntity {
  readonly name: string;
  readonly kind: string;
}

export interface KnowledgeRelation {
  readonly fromName: string;
  readonly toName: string;
  readonly predicate: string;
}

export interface KnowledgeCitation {
  readonly sourceObjectId: string;
  readonly eventId: string;
  readonly sha256: string;
  readonly extractorName: "rules";
  readonly extractorVersion: "v1";
}

export interface KnowledgeRecord {
  readonly id: string;
  readonly projectId: string;
  readonly layer: KnowledgeLayer;
  readonly statement: string;
  readonly subject: string | null;
  readonly predicate: string | null;
  readonly objectText: string | null;
  readonly decisionStatus: DecisionStatus | null;
  readonly context: string | null;
  readonly alternatives: string | null;
  readonly rationale: string | null;
  readonly epistemicStatus: EpistemicStatus;
  readonly confidence: number;
  readonly conflictWith: string | null;
  readonly supersededBy: string | null;
  readonly createdAt: string;
  readonly citation: KnowledgeCitation;
  readonly entities: readonly KnowledgeEntity[];
  readonly relations: readonly KnowledgeRelation[];
}

export interface ExtractionCandidate {
  readonly ingestionId: string;
  readonly projectId: string;
  readonly sourceObjectId: string;
  readonly eventId: string;
  readonly sha256: string;
  readonly mediaType: string;
}

export interface KnowledgeStore {
  claimExtractions(limit: number): Promise<readonly ExtractionCandidate[]>;
  saveExtraction(input: {
    readonly candidate: ExtractionCandidate;
    readonly records: readonly ExtractedRecord[];
  }): Promise<void>;
  failExtraction(ingestionId: string, errorCode: string): Promise<void>;
  getKnowledge(scope: ScopeIds, id: string): Promise<KnowledgeRecord | null>;
  listKnowledge(
    query: ListQuery & {
      readonly projectId: string;
      readonly layer: KnowledgeLayer | null;
    },
  ): Promise<Page<KnowledgeRecord> | null>;
  searchKnowledge(
    query: ListQuery & {
      readonly projectId: string;
      readonly text: string;
      readonly layer: KnowledgeLayer | null;
    },
  ): Promise<Page<KnowledgeRecord> | null>;
  confirmKnowledge(
    scope: ScopeIds,
    id: string,
  ): Promise<KnowledgeRecord | null>;
}

export type ScanDisposition =
  | "stored"
  | "unchanged"
  | "skipped_secret"
  | "skipped_oversize"
  | "skipped_binary";

export interface ProjectRootRecord {
  readonly id: string;
  readonly projectId: string;
  readonly rootPath: string;
  readonly createdAt: string;
}

export interface ScanJob {
  readonly scanRunId: string;
  readonly projectId: string;
  readonly rootPath: string;
  readonly status: "pending" | "running" | "succeeded" | "failed";
}

export interface SnapshotRecord {
  readonly id: string;
  readonly projectId: string;
  readonly scanRunId: string;
  readonly gitCommit: string | null;
  readonly createdAt: string;
}

export interface SnapshotEntryRecord {
  readonly relativePath: string;
  readonly sha256: string | null;
  readonly sizeBytes: number | null;
  readonly disposition: ScanDisposition;
}

export interface SnapshotDiff {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly deleted: readonly string[];
}

export interface StoredScanEntry {
  readonly relativePath: string;
  readonly sha256: string | null;
  readonly sizeBytes: number | null;
  readonly disposition: ScanDisposition;
  readonly mediaType: string | null;
  readonly filename: string | null;
}

export interface IndexerStore {
  registerRoot(input: {
    readonly id: string;
    readonly scope: ScopeIds;
    readonly rootPath: string;
  }): Promise<ProjectRootRecord | null>;
  createScan(input: {
    readonly scanRunId: string;
    readonly outboxId: string;
    readonly scope: ScopeIds;
    readonly rootId: string;
  }): Promise<{ readonly scanRunId: string } | null>;
  getScanJob(scanRunId: string): Promise<ScanJob | null>;
  latestEntries(
    projectId: string,
  ): Promise<
    readonly { readonly path: string; readonly sha256: string | null }[]
  >;
  saveSnapshot(input: {
    readonly snapshotId: string;
    readonly scanRunId: string;
    readonly projectId: string;
    readonly gitCommit: string | null;
    readonly entries: readonly StoredScanEntry[];
  }): Promise<string>;
  failScan(scanRunId: string, errorCode: string): Promise<void>;
  listSnapshots(
    query: ListQuery & { readonly projectId: string },
  ): Promise<Page<SnapshotRecord> | null>;
  listEntries(input: {
    readonly scope: ScopeIds;
    readonly snapshotId: string;
    readonly limit: number;
    readonly afterPath: string | null;
  }): Promise<Page<SnapshotEntryRecord> | null>;
  diffSnapshot(
    scope: ScopeIds,
    snapshotId: string,
  ): Promise<SnapshotDiff | null>;
}

export interface ExtractedRecord {
  readonly layer: KnowledgeLayer;
  readonly statement: string;
  readonly subject: string | null;
  readonly predicate: string | null;
  readonly objectText: string | null;
  readonly decisionStatus: DecisionStatus | null;
  readonly context: string | null;
  readonly alternatives: string | null;
  readonly rationale: string | null;
  readonly epistemicStatus: EpistemicStatus;
  readonly confidence: number;
  readonly entities: readonly KnowledgeEntity[];
  readonly relations: readonly KnowledgeRelation[];
}
