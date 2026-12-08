import { describe, expect, it } from "vitest";
import {
  generateApiKey,
  hashApiKey,
  parseApiKeyHeader,
  parseJsonlEvents,
  parseScopes,
  PROVIDER_CAPABILITIES,
  scopesAllow,
  secretMatches,
} from "./index.js";
import { DomainError } from "./errors.js";

describe("api keys", () => {
  it("stores a hash that is not the secret", () => {
    const generated = generateApiKey();
    expect(generated.secret.startsWith("ub_")).toBe(true);
    expect(generated.keyHash).toHaveLength(64);
    expect(generated.keyHash).not.toContain(generated.secret);
    expect(hashApiKey(generated.secret)).toBe(generated.keyHash);
    expect(parseApiKeyHeader(`Bearer ${generated.secret}`)).toBe(
      generated.secret,
    );
    expect(parseApiKeyHeader("Bearer short")).toBeNull();
  });

  it("compares operator secrets without echoing them", () => {
    expect(
      secretMatches("bootstrap-token-value-0001", "bootstrap-token-value-0001"),
    ).toBe(true);
    expect(
      secretMatches("bootstrap-token-value-0001", "bootstrap-token-value-0002"),
    ).toBe(false);
    expect(secretMatches("short", "bootstrap-token-value-0001")).toBe(false);
  });

  it("treats admin as every scope and rejects unknown scopes", () => {
    expect(scopesAllow(["admin"], "read")).toBe(true);
    expect(scopesAllow(["ingest"], "read")).toBe(false);
    expect(scopesAllow(["read"], "read")).toBe(true);
    expect(() => parseScopes(["owner"])).toThrow(DomainError);
  });
});

describe("provider capabilities", () => {
  it("only claims imports that this build implements", () => {
    const byId = new Map(PROVIDER_CAPABILITIES.map((item) => [item.id, item]));
    expect(byId.get("generic-rest")?.historicalImport).toBe(false);
    expect(byId.get("jsonl-file")?.historicalImport).toBe(true);
    for (const id of ["claude-code", "cursor", "codex", "hermes"]) {
      expect(byId.get(id)?.supported).toBe(false);
      expect(byId.get(id)?.historicalImport).toBe(false);
    }
  });
});

describe("jsonl import", () => {
  it("parses one event per line and rejects a blank document", () => {
    const events = parseJsonlEvents(
      '{"sessionId":"44444444-4444-4444-8444-444444444444","idempotencyKey":"k1","mediaType":"text/plain","contentBase64":"aGVsbG8="}\n',
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.idempotencyKey).toBe("k1");
    expect(() => parseJsonlEvents("\n")).toThrow("jsonl_empty");
    expect(() => parseJsonlEvents("{")).toThrow("jsonl_rejected");
  });
});
