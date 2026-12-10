import { describe, expect, it } from "vitest";
import {
  parseAgents,
  parseCapabilities,
  parseSystemName,
  readProjectScope,
  renderSystems,
  type SystemsModel,
} from "./systems.js";

const ready: SystemsModel = {
  kind: "ready",
  capabilities: [
    {
      id: "cursor",
      supported: false,
      gap: "No verified Cursor history interface is implemented.",
    },
    {
      id: "codex",
      supported: false,
      gap: "No verified Codex export interface is implemented.",
    },
  ],
  credentials: [{ id: "cursor", configured: true }],
  projectName: "cursor",
  agents: [
    {
      id: "44444444-4444-4444-8444-444444444444",
      name: "cursor",
      provider: "cursor",
      createdAt: "2026-12-10T00:00:00.000Z",
    },
  ],
  sessions: [
    {
      id: "55555555-5555-4555-8555-555555555555",
      agentId: "44444444-4444-4444-8444-444444444444",
      createdAt: "2026-12-10T01:00:00.000Z",
    },
  ],
  activity: "ready",
  keyAdmin: true,
  created: null,
  message: null,
};

describe("systems page", () => {
  it("rejects a project address that is not three uuids", () => {
    expect(
      readProjectScope({
        organizationId: "11111111-1111-4111-8111-111111111111",
        workspaceId: "not-a-uuid",
        projectId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toBeNull();
  });

  it("accepts only the known system names", () => {
    expect(parseSystemName("cursor")).toBe("cursor");
    expect(parseSystemName("claude")).toBeNull();
  });

  it("drops a capability row that is missing its gap", () => {
    expect(
      parseCapabilities({
        providers: [{ id: "cursor", supported: false }],
      }),
    ).toBeNull();
  });

  it("drops an agent row that omits the provider", () => {
    expect(parseAgents({ items: [{ id: "a", name: "cursor" }] })).toBeNull();
  });

  it("shows a cursor session on cursor and not on codex", () => {
    const html = renderSystems(ready);
    const cursorAt = html.indexOf(">cursor</h2>");
    const codexAt = html.indexOf(">codex</h2>");
    expect(cursorAt).toBeGreaterThan(-1);
    expect(codexAt).toBeGreaterThan(cursorAt);
    const cursorCard = html.slice(cursorAt, codexAt);
    const codexCard = html.slice(codexAt);
    expect(cursorCard).toContain("55555555-5555-4555-8555-555555555555");
    expect(cursorCard).toContain("No verified Cursor history");
    expect(cursorCard).toContain("Server credential cursor: present");
    expect(codexCard).toContain("No agent is registered for this system.");
    expect(codexCard).not.toContain("55555555-5555-4555-8555-555555555555");
    expect(html).not.toContain("<script");
  });

  it("shows a new connection secret once and keeps the admin key out", () => {
    const html = renderSystems({
      ...ready,
      created: { name: "cursor", secret: "ub_created-secret-value" },
    });
    expect(html).toContain("ub_created-secret-value");
    expect(html).not.toContain("ub_admin-key");
  });
});
