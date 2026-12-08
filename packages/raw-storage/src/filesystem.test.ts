import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DomainError,
  objectRelativePath,
  sha256Hex,
} from "@universal-brain/domain";
import { createFilesystemObjectStore } from "./filesystem.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

describe("filesystem object store", () => {
  it("stores bytes by hash and detects tampering", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ub-objects-"));
    directories.push(root);
    const store = createFilesystemObjectStore(root);
    const bytes = new TextEncoder().encode("hello");
    const first = await store.put(bytes);
    const second = await store.put(bytes);

    expect(second.created).toBe(false);
    expect(second.sha256).toBe(first.sha256);
    await expect(store.read(first.sha256)).resolves.toEqual(bytes);

    const relative = objectRelativePath(first.sha256);
    expect(relative).not.toContain("notes.txt");
    const onDisk = await readFile(path.join(root, relative));
    expect(sha256Hex(onDisk)).toBe(first.sha256);

    await writeFile(path.join(root, relative), "tampered");
    await expect(store.read(first.sha256)).rejects.toMatchObject({
      code: "object_integrity_failed",
    });
  });

  it("removes only the addressed object", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "ub-objects-"));
    directories.push(root);
    const store = createFilesystemObjectStore(root);
    const stored = await store.put(new TextEncoder().encode("bye"));
    await store.remove(stored.sha256);
    await expect(store.read(stored.sha256)).rejects.toBeInstanceOf(DomainError);
  });
});
