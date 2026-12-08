import { describe, expect, it } from "vitest";
import type {
  ExtractionCandidate,
  ExtractedRecord,
  KnowledgeStore,
  ObjectStore,
} from "@universal-brain/domain";
import { sha256Hex } from "@universal-brain/domain";
import { extractPending } from "./extract-pending.js";

const candidate = (mediaType: string, sha256: string): ExtractionCandidate => ({
  ingestionId: "55555555-5555-4555-8555-555555555555",
  projectId: "33333333-3333-4333-8333-333333333333",
  sourceObjectId: "66666666-6666-4666-8666-666666666666",
  eventId: "77777777-7777-4777-8777-777777777777",
  sha256,
  mediaType,
});

function store(input: {
  readonly claimed: readonly ExtractionCandidate[];
  readonly saved: ExtractedRecord[][];
  readonly failed: string[];
}): KnowledgeStore {
  const unused = async (): Promise<never> => {
    throw new Error("knowledge_unused");
  };
  return {
    async claimExtractions() {
      return input.claimed;
    },
    async saveExtraction(entry) {
      input.saved.push([...entry.records]);
    },
    async failExtraction(ingestionId) {
      input.failed.push(ingestionId);
    },
    getKnowledge: unused,
    listKnowledge: unused,
    searchKnowledge: unused,
    confirmKnowledge: unused,
  };
}

describe("extractPending", () => {
  it("records an empty run for non-text and does not read bytes", async () => {
    const reads: string[] = [];
    const saved: ExtractedRecord[][] = [];
    const objects: ObjectStore = {
      put: async () => {
        throw new Error("put_unused");
      },
      read: async (sha256) => {
        reads.push(sha256);
        return new Uint8Array();
      },
      remove: async () => {
        throw new Error("remove_unused");
      },
    };
    const counts = await extractPending(
      store({
        claimed: [candidate("application/octet-stream", "ab".repeat(32))],
        saved,
        failed: [],
      }),
      objects,
      10,
    );
    expect(counts).toEqual({ extracted: 1, failed: 0 });
    expect(saved).toEqual([[]]);
    expect(reads).toEqual([]);
  });

  it("projects text bytes and leaves a failed run when the read throws", async () => {
    const bytes = new TextEncoder().encode("@project billing");
    const digest = sha256Hex(bytes);
    const saved: ExtractedRecord[][] = [];
    const failed: string[] = [];
    const objects: ObjectStore = {
      put: async () => {
        throw new Error("put_unused");
      },
      read: async (sha256) => {
        if (sha256 === digest) return bytes;
        throw new Error("missing");
      },
      remove: async () => {
        throw new Error("remove_unused");
      },
    };
    const counts = await extractPending(
      store({
        claimed: [
          candidate("text/plain", digest),
          candidate("text/plain", "cd".repeat(32)),
        ],
        saved,
        failed,
      }),
      objects,
      10,
    );
    expect(counts).toEqual({ extracted: 1, failed: 1 });
    expect(saved[0]?.[0]?.layer).toBe("project");
    expect(failed).toEqual(["55555555-5555-4555-8555-555555555555"]);
  });
});
