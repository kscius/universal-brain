import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type {
  IndexerStore,
  ObjectStore,
  StoredScanEntry,
} from "@universal-brain/domain";
import { diffManifests, sha256Hex } from "@universal-brain/domain";
import { runProjectScan } from "./scan-project.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("runProjectScan", () => {
  it("stores changed text once, skips secrets, and diffs the tree", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ub-scan-"));
    roots.push(root);
    const sha = "b".repeat(40);
    await mkdir(path.join(root, ".git", "refs", "heads"), { recursive: true });
    await writeFile(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    await writeFile(
      path.join(root, ".git", "refs", "heads", "main"),
      `${sha}\n`,
    );
    await writeFile(path.join(root, "README.md"), "hello\n");
    await writeFile(path.join(root, ".env"), "TOKEN=supersecretvalue\n");
    await writeFile(path.join(root, "blob.bin"), Buffer.from([0, 1, 2, 3]));
    await mkdir(path.join(root, "linked"));
    await writeFile(path.join(root, "notes.txt"), "one\n");
    await writeFile(path.join(root, "big.txt"), "x".repeat(40));

    const puts: string[] = [];
    const objects: ObjectStore = {
      async put(bytes) {
        const digest = sha256Hex(bytes);
        puts.push(digest);
        return { sha256: digest, size: bytes.byteLength, created: true };
      },
      async read() {
        throw new Error("read_unused");
      },
      async remove() {
        throw new Error("remove_unused");
      },
    };
    const saved: StoredScanEntry[][] = [];
    let gitCommit: string | null = null;
    const store = fakeStore(root, saved, (commit) => {
      gitCommit = commit;
    });

    await runProjectScan({
      scanRunId: "11111111-1111-4111-8111-111111111111",
      store,
      objects,
      maxBytes: 32,
      scanRoots: [root],
    });
    expect(gitCommit).toBe(sha);
    expect(saved[0]?.map((entry) => entry.disposition).sort()).toEqual([
      "skipped_binary",
      "skipped_oversize",
      "skipped_secret",
      "stored",
      "stored",
    ]);
    const firstPuts = puts.length;
    expect(firstPuts).toBe(2);

    await writeFile(path.join(root, "notes.txt"), "two\n");
    await writeFile(path.join(root, "extra.txt"), "new\n");
    await rm(path.join(root, "README.md"));
    await runProjectScan({
      scanRunId: "11111111-1111-4111-8111-111111111112",
      store,
      objects,
      maxBytes: 32,
      scanRoots: [root],
    });
    const previous =
      saved[0]?.map((entry) => ({
        path: entry.relativePath,
        sha256: entry.sha256,
      })) ?? [];
    const next =
      saved[1]?.map((entry) => ({
        path: entry.relativePath,
        sha256: entry.sha256,
      })) ?? [];
    expect(diffManifests(previous, next)).toEqual({
      added: ["extra.txt"],
      modified: ["notes.txt"],
      deleted: ["README.md"],
    });
    const secondStored =
      saved[1]?.filter((entry) => entry.disposition === "stored") ?? [];
    expect(secondStored.map((entry) => entry.relativePath).sort()).toEqual([
      "extra.txt",
      "notes.txt",
    ]);
    expect(puts.length).toBe(firstPuts + 2);
  });

  it("does not follow a symlink out of the root", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ub-scan-"));
    const outside = await mkdtemp(path.join(os.tmpdir(), "ub-scan-"));
    roots.push(root, outside);
    await writeFile(path.join(outside, "secret.txt"), "hidden\n");
    await symlink(
      path.join(outside, "secret.txt"),
      path.join(root, "linked.txt"),
    );
    await writeFile(path.join(root, "ok.txt"), "yes\n");
    const saved: StoredScanEntry[][] = [];
    await runProjectScan({
      scanRunId: "11111111-1111-4111-8111-111111111111",
      store: fakeStore(root, saved, () => undefined),
      objects: {
        async put(bytes) {
          return {
            sha256: sha256Hex(bytes),
            size: bytes.byteLength,
            created: true,
          };
        },
        async read() {
          throw new Error("read_unused");
        },
        async remove() {
          throw new Error("remove_unused");
        },
      },
      maxBytes: 32,
      scanRoots: [root],
    });
    expect(saved[0]?.map((entry) => entry.relativePath)).toEqual(["ok.txt"]);
  });

  it("keeps the previous snapshot when a later save fails", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ub-scan-"));
    roots.push(root);
    await writeFile(path.join(root, "README.md"), "hello\n");
    const objects: ObjectStore = {
      async put(bytes) {
        return {
          sha256: sha256Hex(bytes),
          size: bytes.byteLength,
          created: true,
        };
      },
      async read() {
        throw new Error("read_unused");
      },
      async remove() {
        throw new Error("remove_unused");
      },
    };
    const saved: StoredScanEntry[][] = [];
    const store = fakeStore(root, saved, () => undefined);
    store.saveSnapshot = () => Promise.reject(new Error("disk"));
    await expect(
      runProjectScan({
        scanRunId: "11111111-1111-4111-8111-111111111111",
        store,
        objects,
        maxBytes: 32,
        scanRoots: [root],
      }),
    ).rejects.toThrow("disk");
    expect(saved).toEqual([]);
  });
});

function fakeStore(
  root: string,
  saved: StoredScanEntry[][],
  onCommit: (commit: string | null) => void,
): IndexerStore {
  const jobs = new Map<string, "pending" | "succeeded">();
  return {
    async registerRoot() {
      throw new Error("register_unused");
    },
    async createScan() {
      throw new Error("create_unused");
    },
    async getScanJob(scanRunId) {
      return {
        scanRunId,
        projectId: "22222222-2222-4222-8222-222222222222",
        rootPath: root,
        status: jobs.get(scanRunId) ?? "pending",
      };
    },
    async latestEntries() {
      const last = saved.at(-1) ?? [];
      return last.map((entry) => ({
        path: entry.relativePath,
        sha256: entry.sha256,
      }));
    },
    async saveSnapshot(input) {
      saved.push([...input.entries]);
      onCommit(input.gitCommit);
      jobs.set(input.scanRunId, "succeeded");
      return input.snapshotId;
    },
    async failScan() {
      return undefined;
    },
    async listSnapshots() {
      return null;
    },
    async listEntries() {
      return null;
    },
    async diffSnapshot() {
      return null;
    },
  };
}
