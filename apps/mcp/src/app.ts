import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import type { ReadinessReport } from "@universal-brain/database";
import {
  DomainError,
  parseUuid,
  scopesAllow,
  type CanonicalStore,
  type ObjectStore,
  type Principal,
} from "@universal-brain/domain";
import { ingestAuthorizedSource } from "@universal-brain/ingestion-engine";

const TOOLS = [
  "ingest_event",
  "list_project_sessions",
  "get_session_transcript",
] as const;

type ToolName = (typeof TOOLS)[number];

export interface McpDependencies {
  readonly maxBytes: number;
  readonly objects: ObjectStore;
  readonly store: CanonicalStore;
  readonly checkReady: () => Promise<ReadinessReport>;
  authenticate(authorization: string | undefined): Promise<Principal | null>;
}

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

export function buildMcpApp(deps: McpDependencies): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get("/health/live", async () => ({ status: "live" }));
  app.get("/health/ready", async (_request, reply) => {
    const report = await deps.checkReady();
    return report.status === "ready" ? report : reply.code(503).send(report);
  });
  app.post<{ Body: RpcRequest }>("/mcp", async (request, reply) => {
    const body = request.body;
    const id = body?.id ?? null;
    if (body?.method === "notifications/initialized") {
      return reply.code(202).send();
    }
    const principal = await deps.authenticate(request.headers.authorization);
    if (!principal) {
      return reply.code(401).send(rpcError(id, -32001, "unauthorized"));
    }
    if (body?.method === "initialize") {
      return rpc(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "universal-brain", version: "0.1.0" },
      });
    }
    if (body?.method === "tools/list") {
      return rpc(id, {
        tools: TOOLS.map((name) => ({
          name,
          description: name,
          inputSchema: { type: "object" },
        })),
      });
    }
    if (body?.method === "tools/call") {
      const name = body.params?.name;
      if (!isTool(name)) return rpcError(id, -32602, "tool_not_found");
      try {
        const text = await callTool(
          deps,
          principal,
          name,
          body.params?.arguments ?? {},
        );
        return rpc(id, { content: [{ type: "text", text }] });
      } catch (error) {
        const code = error instanceof DomainError ? error.code : "tool_failed";
        return rpc(id, {
          content: [{ type: "text", text: code }],
          isError: true,
        });
      }
    }
    return rpcError(id, -32601, "method_not_found");
  });
  return app;
}

async function callTool(
  deps: McpDependencies,
  principal: Principal,
  name: ToolName,
  args: Record<string, unknown>,
): Promise<string> {
  const scope = {
    organizationId: principal.organizationId,
    workspaceId: parseUuid(stringArg(args, "workspaceId")),
    projectId: parseUuid(stringArg(args, "projectId")),
  };
  if (stringArg(args, "organizationId") !== principal.organizationId) {
    throw new DomainError("scope_not_found");
  }
  if (name === "list_project_sessions") {
    if (!scopesAllow(principal.scopes, "read"))
      throw new DomainError("forbidden");
    const listed = await deps.store.listSessions({
      ...scope,
      limit: 20,
      cursor: null,
    });
    if (!listed) throw new DomainError("scope_not_found");
    return JSON.stringify(listed);
  }
  if (name === "get_session_transcript") {
    if (!scopesAllow(principal.scopes, "read"))
      throw new DomainError("forbidden");
    const found = await deps.store.listSessionEvents({
      ...scope,
      sessionId: parseUuid(stringArg(args, "sessionId")),
    });
    if (!found) throw new DomainError("scope_not_found");
    const sessionId = parseUuid(stringArg(args, "sessionId"));
    await deps.store.appendAudit({
      id: randomUUID(),
      organizationId: principal.organizationId,
      actorKeyId: principal.keyId,
      action: "transcript.read",
      targetId: sessionId,
    });
    return JSON.stringify(found);
  }
  if (!scopesAllow(principal.scopes, "ingest"))
    throw new DomainError("forbidden");
  const result = await ingestAuthorizedSource(deps.objects, deps.store, {
    ...scope,
    sessionId: stringArg(args, "sessionId"),
    idempotencyKey: stringArg(args, "idempotencyKey"),
    mediaType: stringArg(args, "mediaType"),
    contentBase64: stringArg(args, "contentBase64"),
    filename: typeof args.filename === "string" ? args.filename : null,
    maxBytes: deps.maxBytes,
  });
  if (result.status === "rejected") throw new DomainError(result.error);
  return JSON.stringify(result);
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new DomainError("tool_argument_rejected");
  }
  return value;
}

function isTool(name: string | undefined): name is ToolName {
  return (TOOLS as readonly string[]).includes(name ?? "");
}

function rpc(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
