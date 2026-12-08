import { describe, expect, it } from "vitest";
import {
  DomainError,
  requestSha256,
  sha256Hex,
  type IngestionRow,
  type IngestionWork,
  type ObjectStore,
} from "@universal-brain/domain";
import { ingestAuthorizedSource } from "./ingest.js";

const scope = {
  organizationId: "11111111-1111-4111-8111-111111111111",
  workspaceId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  sessionId: "44444444-4444-4444-8444-444444444444",
};

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64");
}

function row(overrides: Partial<IngestionRow> = {}): IngestionRow {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    projectId: scope.projectId,
    sessionId: scope.sessionId,
    idempotencyKey: "import-1",
    requestSha256: "a".repeat(64),
    status: "queued",
    sourceObjectId: "66666666-6666-4666-8666-666666666666",
    eventId: "77777777-7777-4777-8777-777777777777",
    sha256: sha256Hex(Buffer.from("hello")),
    outboxStatus: "pending",
    attempts: 0,
    ...overrides,
  };
}

function objects(): ObjectStore & {
  puts: number;
  removed: string[];
} {
  const files = new Map<string, Uint8Array>();
  const state = { puts: 0, removed: [] as string[] };
  return {
    get puts() {
      return state.puts;
    },
    removed: state.removed,
    async put(bytes) {
      state.puts += 1;
      const sha256 = sha256Hex(bytes);
      const created = !files.has(sha256);
      files.set(sha256, bytes);
      return { sha256, size: bytes.byteLength, created };
    },
    async read(sha256) {
      const found = files.get(sha256);
      if (!found) throw new DomainError("object_missing");
      return found;
    },
    async remove(sha256) {
      state.removed.push(sha256);
      files.delete(sha256);
    },
  };
}

describe("ingestAuthorizedSource", () => {
  it("rejects a secret before writing an object", async () => {
    const storeObjects = objects();
    let worked = false;
    const result = await ingestAuthorizedSource(
      storeObjects,
      {
        async withWork() {
          worked = true;
          throw new Error("should_not_run");
        },
      },
      {
        ...scope,
        idempotencyKey: "import-1",
        mediaType: "text/plain",
        contentBase64: encode("api_key=this-is-long-enough"),
        maxBytes: 1024,
      },
    );
    expect(result).toEqual({ status: "rejected", error: "secret_rejected" });
    expect(storeObjects.puts).toBe(0);
    expect(worked).toBe(false);
  });

  it("replays the same key without writing again", async () => {
    const storeObjects = objects();
    const hello = Buffer.from("hello");
    const existing = row({
      sha256: sha256Hex(hello),
      requestSha256: requestSha256({
        sessionId: scope.sessionId,
        mediaType: "text/plain",
        filename: null,
        contentSha256: sha256Hex(hello),
      }),
    });
    const work: IngestionWork = {
      async lockIngestion() {
        return undefined;
      },
      async sessionInScope() {
        return true;
      },
      async findIngestion() {
        return existing;
      },
      async insertIngestion() {
        throw new Error("insert_unused");
      },
      async isHashReferenced() {
        return true;
      },
    };
    const result = await ingestAuthorizedSource(
      storeObjects,
      {
        async withWork(run) {
          return run(work);
        },
      },
      {
        ...scope,
        idempotencyKey: "import-1",
        mediaType: "text/plain",
        contentBase64: encode("hello"),
        maxBytes: 1024,
      },
    );
    expect(result).toMatchObject({ status: "queued", replayed: true });
    expect(storeObjects.puts).toBe(0);
  });

  it("conflicts when the same key carries a different body", async () => {
    const existing = row({ requestSha256: "b".repeat(64) });
    await expect(
      ingestAuthorizedSource(
        objects(),
        {
          async withWork(run) {
            return run({
              async lockIngestion() {
                return undefined;
              },
              async sessionInScope() {
                return true;
              },
              async findIngestion() {
                return existing;
              },
              async insertIngestion() {
                throw new Error("insert_unused");
              },
              async isHashReferenced() {
                return false;
              },
            });
          },
        },
        {
          ...scope,
          idempotencyKey: "import-1",
          mediaType: "text/plain",
          contentBase64: encode("hello"),
          maxBytes: 1024,
        },
      ),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });
  });

  it("removes a new object when the database insert fails", async () => {
    const storeObjects = objects();
    await expect(
      ingestAuthorizedSource(
        storeObjects,
        {
          async withWork(run) {
            return run({
              async lockIngestion() {
                return undefined;
              },
              async sessionInScope() {
                return true;
              },
              async findIngestion() {
                return null;
              },
              async insertIngestion() {
                throw new Error("database_down");
              },
              async isHashReferenced() {
                return false;
              },
            });
          },
        },
        {
          ...scope,
          idempotencyKey: "import-1",
          mediaType: "text/plain",
          contentBase64: encode("hello"),
          maxBytes: 1024,
        },
      ),
    ).rejects.toThrow("database_down");
    expect(storeObjects.removed).toHaveLength(1);
  });

  it("rejects a path-shaped filename before writing", async () => {
    const storeObjects = objects();
    await expect(
      ingestAuthorizedSource(
        storeObjects,
        {
          async withWork() {
            throw new Error("should_not_run");
          },
        },
        {
          ...scope,
          idempotencyKey: "import-1",
          mediaType: "text/plain",
          filename: "../etc/passwd",
          contentBase64: encode("hello"),
          maxBytes: 1024,
        },
      ),
    ).rejects.toMatchObject({ code: "filename_rejected" });
    expect(storeObjects.puts).toBe(0);
  });

  it("does not write when the session is outside the project scope", async () => {
    const storeObjects = objects();
    await expect(
      ingestAuthorizedSource(
        storeObjects,
        {
          async withWork(run) {
            return run({
              async lockIngestion() {
                return undefined;
              },
              async sessionInScope() {
                return false;
              },
              async findIngestion() {
                return null;
              },
              async insertIngestion() {
                throw new Error("insert_unused");
              },
              async isHashReferenced() {
                return false;
              },
            });
          },
        },
        {
          ...scope,
          idempotencyKey: "import-1",
          mediaType: "text/plain",
          contentBase64: encode("hello"),
          maxBytes: 1024,
        },
      ),
    ).rejects.toMatchObject({ code: "scope_not_found" });
    expect(storeObjects.puts).toBe(0);
  });
});
