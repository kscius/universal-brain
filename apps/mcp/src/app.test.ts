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

  it("audits a transcript read and hides the body when the audit fails", async () => {
    const organizationId = "11111111-1111-4111-8111-111111111111";
    const sessionId = "44444444-4444-4444-8444-444444444444";
    const audits: { action: string; targetId: string | null }[] = [];
    const events = {
      events: [{ id: "event-secret-marker" }],
      truncated: false,
    };
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    const base = deps();
    const store = {
      listSessions: async () => ({ items: [], nextCursor: null }),
      listSessionEvents: async () => events,
      appendAudit: async (input: {
        action: string;
        targetId: string | null;
      }) => {
        audits.push(input);
      },
    };
    const app = buildMcpApp({
      ...base,
      store: store as unknown as CanonicalStore,
    });
    const ok = await app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: "Bearer ub_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
      payload: {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "get_session_transcript",
          arguments: {
            organizationId,
            workspaceId: "22222222-2222-4222-8222-222222222222",
            projectId: "33333333-3333-4333-8333-333333333333",
            sessionId,
          },
        },
      },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain("event-secret-marker");
    expect(audits).toMatchObject([
      {
        action: "transcript.read",
        targetId: sessionId,
        actorKeyId: organizationId,
        organizationId,
      },
    ]);
    const failing = buildMcpApp({
      ...base,
      store: {
        ...store,
        appendAudit: unused,
      } as unknown as CanonicalStore,
    });
    const denied = await failing.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        authorization: "Bearer ub_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
      payload: {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "get_session_transcript",
          arguments: {
            organizationId,
            workspaceId: "22222222-2222-4222-8222-222222222222",
            projectId: "33333333-3333-4333-8333-333333333333",
            sessionId,
          },
        },
      },
    });
    expect(denied.statusCode).toBe(200);
    expect(denied.body).not.toContain("event-secret-marker");
    expect(denied.body).toContain("tool_failed");
    await app.close();
    await failing.close();
  });
});
