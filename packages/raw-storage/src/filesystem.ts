import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  DomainError,
  objectRelativePath,
  sha256Hex,
  type ObjectStore,
  type StoredObject,
} from "@universal-brain/domain";

export function createFilesystemObjectStore(root: string): ObjectStore {
  const resolvedRoot = path.resolve(root);
  return {
    put(bytes: Uint8Array): Promise<StoredObject> {
      return putObject(resolvedRoot, bytes);
    },
    read(sha256: string): Promise<Uint8Array> {
      return readObject(resolvedRoot, sha256);
    },
    remove(sha256: string): Promise<void> {
      return removeObject(resolvedRoot, sha256);
    },
  };
}

async function putObject(
  root: string,
  bytes: Uint8Array,
): Promise<StoredObject> {
  const sha256 = sha256Hex(bytes);
  const finalPath = safePath(root, objectRelativePath(sha256));
  const existing = await readRegularFile(finalPath);
  if (existing) {
    if (sha256Hex(existing) !== sha256) {
      throw new DomainError("object_integrity_failed");
    }
    return { sha256, size: existing.byteLength, created: false };
  }

  const tempPath = path.join(root, ".tmp", randomUUID());
  await mkdir(path.dirname(tempPath), { recursive: true });
  await mkdir(path.dirname(finalPath), { recursive: true });
  const handle = await open(tempPath, "w", 0o600);
  try {
    await handle.write(Buffer.from(bytes));
    await handle.sync();
  } finally {
    await handle.close();
  }

  const written = await readFile(tempPath);
  if (sha256Hex(written) !== sha256) {
    await rm(tempPath, { force: true });
    throw new DomainError("object_integrity_failed");
  }

  try {
    await rename(tempPath, finalPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
  return { sha256, size: bytes.byteLength, created: true };
}

async function readObject(root: string, sha256: string): Promise<Uint8Array> {
  const finalPath = safePath(root, objectRelativePath(sha256));
  const bytes = await readRegularFile(finalPath);
  if (!bytes) throw new DomainError("object_missing");
  if (sha256Hex(bytes) !== sha256)
    throw new DomainError("object_integrity_failed");
  return bytes;
}

async function removeObject(root: string, sha256: string): Promise<void> {
  const finalPath = safePath(root, objectRelativePath(sha256));
  await rm(finalPath, { force: true });
}

async function readRegularFile(filePath: string): Promise<Uint8Array | null> {
  let info;
  try {
    info = await lstat(filePath);
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new DomainError("object_path_rejected");
  }
  return new Uint8Array(await readFile(filePath));
}

function safePath(root: string, relative: string): string {
  const full = path.resolve(root, relative);
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (!full.startsWith(prefix)) throw new DomainError("object_path_rejected");
  return full;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
