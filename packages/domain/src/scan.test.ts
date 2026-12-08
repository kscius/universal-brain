import { describe, expect, it } from "vitest";
import { DomainError } from "./errors.js";
import {
  authorizeRoot,
  diffManifests,
  gitCommitFromHead,
  isSecretFilename,
  parseOutboxPayload,
  settleScanAttempt,
} from "./scan.js";

const home = "/home/dev";
const allow = ["/srv/work"];

describe("authorizeRoot", () => {
  it("rejects a path outside the allowlist", () => {
    expect(() =>
      authorizeRoot({
        allowRealPaths: allow,
        requestedRealPath: "/tmp/other",
        homeRealPath: home,
      }),
    ).toThrow(DomainError);
  });

  it("rejects the home directory even when it is allowlisted", () => {
    expect(() =>
      authorizeRoot({
        allowRealPaths: [home],
        requestedRealPath: "/home/dev/app",
        homeRealPath: home,
      }),
    ).toThrow(DomainError);
  });

  it("accepts a project directory inside an allowlist entry", () => {
    expect(() =>
      authorizeRoot({
        allowRealPaths: allow,
        requestedRealPath: "/srv/work/app",
        homeRealPath: home,
      }),
    ).not.toThrow();
  });
});

describe("diffManifests", () => {
  it("reports added, modified, and deleted paths", () => {
    const diff = diffManifests(
      [
        { path: "keep.txt", sha256: "a" },
        { path: "edit.txt", sha256: "b" },
        { path: "gone.txt", sha256: "c" },
      ],
      [
        { path: "keep.txt", sha256: "a" },
        { path: "edit.txt", sha256: "d" },
        { path: "new.txt", sha256: "e" },
      ],
    );
    expect(diff).toEqual({
      added: ["new.txt"],
      modified: ["edit.txt"],
      deleted: ["gone.txt"],
    });
  });
});

describe("gitCommitFromHead", () => {
  it("reads a branch ref and a detached commit", () => {
    const sha = "a".repeat(40);
    expect(gitCommitFromHead(`ref: refs/heads/main\n`, `${sha}\n`)).toBe(sha);
    expect(gitCommitFromHead(sha, null)).toBe(sha);
    expect(gitCommitFromHead("ref: refs/../heads/main", "nope")).toBeNull();
  });
});

describe("secret filenames", () => {
  it("matches env files and private keys", () => {
    expect(isSecretFilename(".env")).toBe(true);
    expect(isSecretFilename(".env.local")).toBe(true);
    expect(isSecretFilename("id_rsa")).toBe(true);
    expect(isSecretFilename("README.md")).toBe(false);
  });
});

describe("parseOutboxPayload", () => {
  it("accepts a scan payload and a legacy ingestion payload", () => {
    const scan = parseOutboxPayload({
      kind: "scan",
      scanRunId: "11111111-1111-4111-8111-111111111111",
      projectId: "22222222-2222-4222-8222-222222222222",
    });
    expect(scan.kind).toBe("scan");
    const ingestion = parseOutboxPayload({
      ingestionId: "55555555-5555-4555-8555-555555555555",
      projectId: "33333333-3333-4333-8333-333333333333",
      sourceObjectId: "66666666-6666-4666-8666-666666666666",
      sha256: "ab".repeat(32),
      eventId: "77777777-7777-4777-8777-777777777777",
    });
    expect(ingestion.kind).toBe("ingestion");
  });
});

describe("settleScanAttempt", () => {
  it("does not fail the scan on the first attempt", async () => {
    let failed = 0;
    await expect(
      settleScanAttempt({
        attempts: 1,
        limit: 5,
        run: () => Promise.reject(new Error("disk")),
        fail: () => {
          failed += 1;
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow("disk");
    expect(failed).toBe(0);
  });

  it("fails the scan only at the attempt limit", async () => {
    let failed = 0;
    await expect(
      settleScanAttempt({
        attempts: 5,
        limit: 5,
        run: () => Promise.reject(new Error("disk")),
        fail: () => {
          failed += 1;
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow("disk");
    expect(failed).toBe(1);
  });
});
