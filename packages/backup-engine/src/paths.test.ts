import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BackupError,
  backupsToDelete,
  countBackupSets,
  pathsOverlap,
  pruneBackupSets,
  resolveBackupChild,
  resolveExportChild,
} from "./paths.js";

describe("backup paths", () => {
  it("keeps the newest backup names", () => {
    const names = [
      "backup-20260101T000000Z",
      "backup-20260103T000000Z",
      "exports",
      "backup-20260102T000000Z",
      "notes",
    ];
    expect(backupsToDelete(names, 2)).toEqual(["backup-20260101T000000Z"]);
  });

  it("rejects a backup id that leaves the root", () => {
    expect(() => resolveBackupChild("/var/backups", "../objects")).toThrow(
      BackupError,
    );
    expect(() => resolveExportChild("/var/backups", "not-a-uuid")).toThrow(
      BackupError,
    );
    expect(pathsOverlap("/data/objects", "/data/objects/nested")).toBe(true);
    expect(pathsOverlap("/data/objects", "/data/backups")).toBe(false);
  });

  it("does not delete a symlink or a directory outside the backup root", async () => {
    const root = await mkdirTemp("ub-backup-");
    const outside = await mkdirTemp("ub-outside-");
    const kept = "backup-20260102T000000Z";
    const linked = "backup-20260101T000000Z";
    await mkdir(path.join(root, kept));
    await symlink(outside, path.join(root, linked));
    await writeFile(path.join(outside, "keep.txt"), "stay");

    await expect(countBackupSets(root)).resolves.toBe(2);
    await expect(pruneBackupSets(root, 1)).resolves.toEqual([linked]);
    await expect(countBackupSets(path.join(root, "missing"))).resolves.toBe(0);
    await expect(readKept(outside)).resolves.toBe("stay");
  });
});

function mkdirTemp(prefix: string): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

function readKept(dir: string): Promise<string> {
  return readFile(path.join(dir, "keep.txt"), "utf8");
}
