import {
  assertNoSecret,
  decodeBase64Content,
  DomainError,
  parseFilename,
  parseIdempotencyKey,
  parseMediaType,
  parseUuid,
  requestSha256,
  sha256Hex,
  type IngestionRow,
  type IngestionStore,
  type ObjectStore,
} from "@universal-brain/domain";

export interface IngestCommand {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
  readonly mediaType: string;
  readonly filename?: string | null;
  readonly contentBase64: string;
  readonly maxBytes: number;
}

export type IngestResult =
  | {
      readonly status: "queued";
      readonly replayed: boolean;
      readonly ingestionId: string;
      readonly sourceObjectId: string;
      readonly sha256: string;
      readonly eventId: string;
      readonly outboxStatus: IngestionRow["outboxStatus"];
    }
  | { readonly status: "rejected"; readonly error: "secret_rejected" };

export async function ingestAuthorizedSource(
  objects: ObjectStore,
  store: IngestionStore,
  command: IngestCommand,
): Promise<IngestResult> {
  const scope = {
    organizationId: parseUuid(command.organizationId),
    workspaceId: parseUuid(command.workspaceId),
    projectId: parseUuid(command.projectId),
    sessionId: parseUuid(command.sessionId),
  };
  const idempotencyKey = parseIdempotencyKey(command.idempotencyKey);
  const mediaType = parseMediaType(command.mediaType);
  const filename = parseFilename(command.filename);
  const bytes = decodeBase64Content(command.contentBase64, command.maxBytes);
  try {
    assertNoSecret(bytes);
  } catch (error) {
    if (error instanceof DomainError && error.code === "secret_rejected") {
      return { status: "rejected", error: "secret_rejected" };
    }
    throw error;
  }

  const contentSha256 = sha256Hex(bytes);
  const fingerprint = requestSha256({
    sessionId: scope.sessionId,
    mediaType,
    filename,
    contentSha256,
  });

  return store.withWork(async (work) => {
    if (!(await work.sessionInScope(scope))) {
      throw new DomainError("scope_not_found");
    }
    await work.lockIngestion(scope.projectId, idempotencyKey, contentSha256);
    const existing = await work.findIngestion(scope.projectId, idempotencyKey);
    if (existing) {
      if (existing.requestSha256 !== fingerprint) {
        throw new DomainError("idempotency_conflict");
      }
      return toQueued(existing, true);
    }

    const put = await objects.put(bytes);
    try {
      const row = await work.insertIngestion({
        ...scope,
        idempotencyKey,
        requestSha256: fingerprint,
        sha256: put.sha256,
        sizeBytes: put.size,
        mediaType,
        filename,
      });
      return toQueued(row, false);
    } catch (error) {
      if (
        put.created &&
        !(await work.isHashReferenced(scope.projectId, put.sha256))
      ) {
        await objects.remove(put.sha256);
      }
      throw error;
    }
  });
}

function toQueued(row: IngestionRow, replayed: boolean): IngestResult {
  return {
    status: "queued",
    replayed,
    ingestionId: row.id,
    sourceObjectId: row.sourceObjectId,
    sha256: row.sha256,
    eventId: row.eventId,
    outboxStatus: row.outboxStatus,
  };
}
