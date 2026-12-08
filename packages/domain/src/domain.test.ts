import { describe, expect, it } from "vitest";
import { DomainError } from "./errors.js";
import {
  decodeBase64Content,
  decodeCursor,
  encodeCursor,
  objectRelativePath,
  sha256Hex,
} from "./index.js";
import { assertNoSecret } from "./secrets.js";

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

describe("content address", () => {
  it("hashes bytes and refuses to put a filename in the object path", () => {
    const hash = sha256Hex(text("hello"));
    expect(hash).toHaveLength(64);
    expect(objectRelativePath(hash)).toBe(`${hash.slice(0, 2)}/${hash}`);
    expect(objectRelativePath(hash)).not.toContain("notes.txt");
  });

  it("rejects a path-shaped digest", () => {
    expect(() => objectRelativePath("../etc/passwd")).toThrow(DomainError);
  });

  it("rejects an oversized payload before trusting the decoded length", () => {
    expect(() => decodeBase64Content("YQ==", 0)).toThrow("content_too_large");
    expect(() => decodeBase64Content("AAAA", 1)).toThrow(DomainError);
  });
});

describe("secret rejection", () => {
  it("rejects private keys, cloud key ids, assignments, and bearer tokens", () => {
    const samples = [
      "-----BEGIN RSA PRIVATE KEY-----\nabc",
      "key AKIAIOSFODNN7EXAMPLE next",
      "api_key=this-is-long-enough",
      "Bearer abcdefghijklmnopqrstuvwxyz",
    ];
    for (const sample of samples) {
      expect(() => assertNoSecret(text(sample))).toThrow("secret_rejected");
    }
  });

  it("keeps an ordinary note", () => {
    expect(() =>
      assertNoSecret(text("The agent stored a project note.")),
    ).not.toThrow();
  });

  it("does not include the secret in the error", () => {
    const secret = "api_key=this-is-long-enough";
    try {
      assertNoSecret(text(secret));
      throw new Error("expected rejection");
    } catch (error) {
      expect(error).toBeInstanceOf(DomainError);
      expect((error as Error).message).toBe("secret_rejected");
      expect((error as Error).message).not.toContain("this-is-long-enough");
    }
  });
});

describe("cursors", () => {
  it("round-trips a timestamp and id", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const createdAt = "2026-12-07T00:00:00.000Z";
    expect(decodeCursor(encodeCursor(createdAt, id))).toEqual({
      createdAt,
      id,
    });
  });
});
