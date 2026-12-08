import { describe, expect, it } from "vitest";
import { DomainError } from "./errors.js";
import {
  extractRulesV1,
  isTextMedia,
  knowledgeRecordId,
  parseKnowledgeLayer,
  parseSearchText,
} from "./extract.js";

const projectId = "33333333-3333-4333-8333-333333333333";
const sourceId = "66666666-6666-4666-8666-666666666666";

describe("extractRulesV1", () => {
  it("stores unmarked text as one observed episode", () => {
    const records = extractRulesV1("hello from the session");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      layer: "episodic",
      statement: "hello from the session",
      epistemicStatus: "observed",
      confidence: 1,
    });
  });

  it("projects every derived layer from markers", () => {
    const records = extractRulesV1(
      [
        "@project billing service",
        "",
        "@decision use postgres",
        "status: accepted",
        "context: local compose",
        "alternatives: sqlite",
        "rationale: already running",
        "",
        "@procedure deploy",
        "step: build the image",
        "step: start compose",
        "",
        "@architecture api depends on postgres",
        "",
        "@entity ledger kind=module",
        "",
        "@fact ledger | stores | events",
      ].join("\n"),
    );
    expect(records.map((record) => record.layer)).toEqual([
      "project",
      "decision",
      "procedural",
      "architectural",
      "semantic",
      "semantic",
    ]);
    expect(records[1]).toMatchObject({
      decisionStatus: "accepted",
      context: "local compose",
      epistemicStatus: "extracted",
    });
    expect(records[2]?.statement).toBe(
      "deploy\n1. build the image\n2. start compose",
    );
    expect(records[3]?.relations).toEqual([
      { fromName: "api", toName: "postgres", predicate: "depends_on" },
    ]);
    expect(records[4]?.entities).toEqual([{ name: "ledger", kind: "module" }]);
    expect(records[5]).toMatchObject({
      subject: "ledger",
      predicate: "stores",
      objectText: "events",
    });
  });

  it("keeps ids stable for the same source and block", () => {
    const first = knowledgeRecordId(projectId, sourceId, 0, "episodic");
    const second = knowledgeRecordId(projectId, sourceId, 0, "episodic");
    expect(first).toBe(second);
    expect(first).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("treats only text and json as extractable media", () => {
    expect(isTextMedia("text/plain")).toBe(true);
    expect(isTextMedia("application/json")).toBe(true);
    expect(isTextMedia("application/octet-stream")).toBe(false);
  });

  it("rejects an unknown layer and an empty search", () => {
    expect(parseKnowledgeLayer(undefined)).toBeNull();
    expect(() => parseKnowledgeLayer("raw")).toThrow(DomainError);
    expect(() => parseSearchText("  ")).toThrow(DomainError);
  });
});
