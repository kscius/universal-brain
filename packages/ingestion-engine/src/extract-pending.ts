import {
  DomainError,
  extractRulesV1,
  isTextMedia,
  sha256Hex,
  type ExtractedRecord,
  type KnowledgeStore,
  type ObjectStore,
} from "@universal-brain/domain";

export interface ExtractionCounts {
  readonly extracted: number;
  readonly failed: number;
}

export async function extractPending(
  store: KnowledgeStore,
  objects: ObjectStore,
  limit: number,
): Promise<ExtractionCounts> {
  const claimed = await store.claimExtractions(limit);
  let extracted = 0;
  let failed = 0;
  for (const candidate of claimed) {
    try {
      const records = await recordsFor(candidate, objects);
      await store.saveExtraction({ candidate, records });
      extracted += 1;
    } catch {
      await store.failExtraction(candidate.ingestionId, "extract_failed");
      failed += 1;
    }
  }
  return { extracted, failed };
}

async function recordsFor(
  candidate: {
    readonly mediaType: string;
    readonly sha256: string;
  },
  objects: ObjectStore,
): Promise<readonly ExtractedRecord[]> {
  if (!isTextMedia(candidate.mediaType)) return [];
  const bytes = await objects.read(candidate.sha256);
  if (sha256Hex(bytes) !== candidate.sha256) {
    throw new DomainError("object_integrity_failed");
  }
  return extractRulesV1(
    new TextDecoder("utf-8", { fatal: false }).decode(bytes),
  );
}
