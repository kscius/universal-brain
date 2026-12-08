import { describe, expect, it } from "vitest";
import type { ReadinessReport } from "@universal-brain/database";
import type { CanonicalStore } from "@universal-brain/domain";
import { buildMcpApp, type McpDependencies } from "./app.js";

const ready: ReadinessReport = {
  status: "ready",
  checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
};

function deps(): McpDependencies {
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  const store = {
    listSessions: async () => ({
      items: [{ id: "session-1" }],
      nextCursor: null,
    }),
  } as unknown as CanonicalStore;
  return {
    maxBytes: 1024,
    objects: { put: unused, read: unused, remove: unused },
    store,
    checkReady: async () => ready,
    authenticate: async (header) =>
      header === "Bearer ub_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        ? {
            keyId: "11111111-1111-4111-8111-111111111111",
            organizationId: "11111111-1111-4111-8111-111111111111",
            scopes: ["read"],
          }
        : null,
  };
}

describe("mcp adapter", () => {
  it("lists only the implemented tools", async () => {
    const app = buildMcpApp(deps());
    const missing = await app.inject({
      method: "POST",
      url: "/mcp",
      payload: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    });
    expect(missing.statusCode).toBe(401);
    const listed = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: "Bearer ub_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
      payload: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    });
    const names = listed
      .json()
      .result.tools.map((tool: { name: string }) => tool.name);
    expect(names).toEqual([
      "ingest_event",
      "list_project_sessions",
      "get_session_transcript",
    ]);
    expect(names).not.toContain("search_knowledge");
    await app.close();
  });
});
