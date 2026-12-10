import { escapeHtml } from "./page.js";
import { appDocument } from "./shell.js";
import { readCapped, TIMEOUT_MS } from "./load.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SYSTEMS = [
  "generic-rest",
  "jsonl-file",
  "claude-code",
  "cursor",
  "codex",
  "hermes",
] as const;

const CREDENTIAL_FOR: Record<string, string> = {
  "claude-code": "anthropic",
  cursor: "cursor",
  codex: "openai",
};

export type SystemName = (typeof SYSTEMS)[number];

export interface ProjectScope {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
}

export interface SystemCapability {
  readonly id: string;
  readonly supported: boolean;
  readonly gap: string;
}

export interface CredentialFlag {
  readonly id: string;
  readonly configured: boolean;
}

export interface AgentRow {
  readonly id: string;
  readonly name: string;
  readonly provider: string;
  readonly createdAt: string;
}

export interface SessionRow {
  readonly id: string;
  readonly agentId: string;
  readonly createdAt: string;
}

export type ActivityState =
  "unconfigured" | "denied" | "missing" | "unreadable" | "ready";

export interface SystemsModel {
  readonly kind: "unreadable" | "ready";
  readonly capabilities: readonly SystemCapability[];
  readonly credentials: readonly CredentialFlag[];
  readonly projectName: string | null;
  readonly agents: readonly AgentRow[];
  readonly sessions: readonly SessionRow[];
  readonly activity: ActivityState;
  readonly keyAdmin: boolean;
  readonly created: { readonly name: string; readonly secret: string } | null;
  readonly message: string | null;
}

export function readProjectScope(source: {
  readonly organizationId?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly projectId?: string | undefined;
}): ProjectScope | null {
  const organizationId = source.organizationId?.trim() ?? "";
  const workspaceId = source.workspaceId?.trim() ?? "";
  const projectId = source.projectId?.trim() ?? "";
  if (
    !UUID.test(organizationId) ||
    !UUID.test(workspaceId) ||
    !UUID.test(projectId)
  ) {
    return null;
  }
  return { organizationId, workspaceId, projectId };
}

export function parseSystemName(value: string | null): SystemName | null {
  const name = (value ?? "").trim();
  return (SYSTEMS as readonly string[]).includes(name)
    ? (name as SystemName)
    : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCapabilities(
  body: unknown,
): readonly SystemCapability[] | null {
  if (!isRecord(body) || !Array.isArray(body.providers)) return null;
  const rows: SystemCapability[] = [];
  for (const entry of body.providers) {
    if (!isRecord(entry) || typeof entry.supported !== "boolean") return null;
    const id = typeof entry.id === "string" ? entry.id : "";
    const gap = typeof entry.gap === "string" ? entry.gap : "";
    if (
      id.length === 0 ||
      id.length > 40 ||
      gap.length === 0 ||
      gap.length > 400
    ) {
      return null;
    }
    rows.push({ id, supported: entry.supported, gap });
  }
  return rows;
}

export function parseCredentials(body: unknown): readonly CredentialFlag[] {
  if (!isRecord(body) || !Array.isArray(body.llmProviders)) return [];
  const rows: CredentialFlag[] = [];
  for (const entry of body.llmProviders) {
    if (!isRecord(entry) || typeof entry.configured !== "boolean") continue;
    if (
      typeof entry.id !== "string" ||
      entry.id.length === 0 ||
      entry.id.length > 40
    ) {
      continue;
    }
    rows.push({ id: entry.id, configured: entry.configured });
  }
  return rows;
}

export function parseAgents(body: unknown): readonly AgentRow[] | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  const rows: AgentRow[] = [];
  for (const entry of body.items.slice(0, 20)) {
    if (!isRecord(entry)) return null;
    if (
      typeof entry.id !== "string" ||
      typeof entry.name !== "string" ||
      typeof entry.provider !== "string" ||
      typeof entry.createdAt !== "string"
    ) {
      return null;
    }
    rows.push({
      id: entry.id,
      name: entry.name,
      provider: entry.provider,
      createdAt: entry.createdAt,
    });
  }
  return rows;
}

export function parseSessions(body: unknown): readonly SessionRow[] | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  const rows: SessionRow[] = [];
  for (const entry of body.items.slice(0, 20)) {
    if (!isRecord(entry)) return null;
    if (
      typeof entry.id !== "string" ||
      typeof entry.agentId !== "string" ||
      typeof entry.createdAt !== "string"
    ) {
      return null;
    }
    rows.push({
      id: entry.id,
      agentId: entry.agentId,
      createdAt: entry.createdAt,
    });
  }
  return rows;
}

function projectName(body: unknown, projectId: string): string | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  for (const entry of body.items) {
    if (!isRecord(entry)) return null;
    if (entry.id === projectId && typeof entry.name === "string")
      return entry.name;
  }
  return null;
}

async function readJson(
  fetchImpl: typeof fetch,
  url: URL,
  apiKey: string | null,
): Promise<{ readonly status: number; readonly body: unknown } | null> {
  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {},
    });
    const text = await readCapped(response);
    if (text === null) return null;
    return { status: response.status, body: JSON.parse(text) as unknown };
  } catch {
    return null;
  }
}

function activityState(
  statuses: readonly number[],
): Exclude<ActivityState, "unconfigured"> {
  if (statuses.some((status) => status === 401 || status === 403))
    return "denied";
  if (statuses.some((status) => status === 404)) return "missing";
  if (statuses.every((status) => status === 200)) return "ready";
  return "unreadable";
}

export async function loadSystems(
  origin: URL,
  scope: ProjectScope | null,
  apiKey: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<SystemsModel> {
  const providers = await readJson(
    fetchImpl,
    new URL("/api/v1/providers", origin),
    null,
  );
  const capabilities =
    providers && providers.status === 200
      ? parseCapabilities(providers.body)
      : null;
  if (!capabilities) {
    return {
      kind: "unreadable",
      capabilities: [],
      credentials: [],
      projectName: null,
      agents: [],
      sessions: [],
      activity: "unreadable",
      keyAdmin: false,
      created: null,
      message: null,
    };
  }
  const service = await readJson(fetchImpl, new URL("/api/v1", origin), null);
  const credentials =
    service && service.status === 200 ? parseCredentials(service.body) : [];
  if (!scope || !apiKey) {
    return {
      kind: "ready",
      capabilities,
      credentials,
      projectName: null,
      agents: [],
      sessions: [],
      activity: "unconfigured",
      keyAdmin: false,
      created: null,
      message: null,
    };
  }
  const base = `/api/v1/organizations/${scope.organizationId}/workspaces/${scope.workspaceId}`;
  const project = `${base}/projects/${scope.projectId}`;
  const [projects, agents, sessions] = await Promise.all([
    readJson(fetchImpl, new URL(base + "/projects?limit=20", origin), apiKey),
    readJson(fetchImpl, new URL(project + "/agents?limit=20", origin), apiKey),
    readJson(
      fetchImpl,
      new URL(project + "/sessions?limit=20", origin),
      apiKey,
    ),
  ]);
  const reads = [projects, agents, sessions];
  if (reads.some((item) => item === null)) {
    return {
      kind: "ready",
      capabilities,
      credentials,
      projectName: null,
      agents: [],
      sessions: [],
      activity: "unreadable",
      keyAdmin: false,
      created: null,
      message: null,
    };
  }
  const present = reads as {
    readonly status: number;
    readonly body: unknown;
  }[];
  const activity = activityState(present.map((item) => item.status));
  const agentRows = activity === "ready" ? parseAgents(present[1]?.body) : [];
  const sessionRows =
    activity === "ready" ? parseSessions(present[2]?.body) : [];
  if (agentRows === null || sessionRows === null) {
    return {
      kind: "ready",
      capabilities,
      credentials,
      projectName: null,
      agents: [],
      sessions: [],
      activity: "unreadable",
      keyAdmin: false,
      created: null,
      message: null,
    };
  }
  return {
    kind: "ready",
    capabilities,
    credentials,
    projectName:
      activity === "ready"
        ? projectName(present[0]?.body, scope.projectId)
        : null,
    agents: agentRows,
    sessions: sessionRows,
    activity,
    keyAdmin: false,
    created: null,
    message: null,
  };
}

function credentialLine(
  systemId: string,
  credentials: readonly CredentialFlag[],
): string {
  const id = CREDENTIAL_FOR[systemId];
  if (!id) return "This system has no outbound credential in this build.";
  const flag = credentials.find((item) => item.id === id);
  const configured = flag?.configured === true;
  return `Server credential ${id}: ${configured ? "present" : "absent"}. The dashboard cannot change it.`;
}

function activityCopy(
  activity: ActivityState,
  agents: readonly AgentRow[],
  sessions: readonly SessionRow[],
): string {
  if (activity === "unconfigured") return "Activity is not configured.";
  if (activity === "denied") return "The key cannot read this project.";
  if (activity === "missing") return "That project was not found.";
  if (activity === "unreadable") return "Activity could not be read.";
  if (agents.length === 0) return "No agent is registered for this system.";
  if (sessions.length === 0) return "No sessions.";
  return "";
}

export function renderSystems(model: SystemsModel): string {
  const body =
    model.kind === "unreadable"
      ? `<p class="notice">Systems could not be read.</p>`
      : `${model.message ? `<p class="alert" role="alert">${escapeHtml(model.message)}</p>` : ""}
<p>A connection key is a Universal Brain bearer token for that client. It is shown once and is not stored here. This build does not read Claude Code, Cursor, Codex, or Hermes history. The MCP address on this host is <code>127.0.0.1:4001</code>.</p>
${model.projectName ? `<p class="meta">Project <span translate="no">${escapeHtml(model.projectName)}</span></p>` : ""}
${model.capabilities
  .map((system) => {
    const agents = model.agents.filter((agent) => agent.provider === system.id);
    const agentIds = new Set(agents.map((agent) => agent.id));
    const sessions = model.sessions.filter((session) =>
      agentIds.has(session.agentId),
    );
    const note = activityCopy(model.activity, agents, sessions);
    const secret =
      model.created && model.created.name === system.id
        ? `<p class="notice">Key ${escapeHtml(model.created.name)} was created. Copy it now.</p>
<pre translate="no">${escapeHtml(model.created.secret)}</pre>`
        : "";
    const form = model.keyAdmin
      ? `<form method="post" action="/systems">
<input type="hidden" name="provider" value="${escapeHtml(system.id)}">
<button type="submit">Create connection key</button>
</form>`
      : `<p class="notice">Key creation is not configured.</p>`;
    const people =
      agents.length === 0
        ? ""
        : `<ul class="log">
${agents
  .map(
    (agent) =>
      `<li><span class="cap-name" translate="no">${escapeHtml(agent.name)}</span><code translate="no">${escapeHtml(agent.id)}</code></li>`,
  )
  .join("\n")}
</ul>`;
    const history =
      sessions.length === 0
        ? ""
        : `<ul class="log">
${sessions
  .map(
    (session) =>
      `<li class="snap"><code translate="no">${escapeHtml(session.id)}</code> <span>${escapeHtml(session.createdAt)}</span></li>`,
  )
  .join("\n")}
</ul>`;
    return `<section class="block">
<h2 translate="no">${escapeHtml(system.id)}</h2>
<p>${escapeHtml(system.gap)}</p>
<p class="meta">Capture supported: ${system.supported ? "yes" : "no"}. ${escapeHtml(credentialLine(system.id, model.credentials))}</p>
${secret}
${form}
${note ? `<p class="notice">${escapeHtml(note)}</p>` : ""}
${people}
${history}
</section>`;
  })
  .join("\n")}`;
  return appDocument({
    title: "Systems · Universal Brain",
    active: "systems",
    main: `<header class="pagehead"><p class="kicker">Clients</p><h1>Systems</h1></header>
${body}`,
  });
}
