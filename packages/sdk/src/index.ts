export interface BrainClientOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetchImpl?: typeof fetch;
}

export class BrainRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "BrainRequestError";
    this.status = status;
    this.code = code;
  }
}

export class UniversalBrainClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BrainClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  createAgent(input: {
    organizationId: string;
    workspaceId: string;
    projectId: string;
    name: string;
    provider: string;
  }): Promise<{ id: string; provider: string }> {
    return this.send(
      "POST",
      `/api/v1/organizations/${input.organizationId}/workspaces/${input.workspaceId}/projects/${input.projectId}/agents`,
      { name: input.name, provider: input.provider },
    );
  }

  createSession(input: {
    organizationId: string;
    workspaceId: string;
    projectId: string;
    agentId: string;
    externalId?: string;
  }): Promise<{ id: string; externalId: string | null }> {
    return this.send(
      "POST",
      `/api/v1/organizations/${input.organizationId}/workspaces/${input.workspaceId}/projects/${input.projectId}/sessions`,
      {
        agentId: input.agentId,
        ...(input.externalId ? { externalId: input.externalId } : {}),
      },
    );
  }

  ingest(input: {
    organizationId: string;
    workspaceId: string;
    projectId: string;
    sessionId: string;
    idempotencyKey: string;
    mediaType: string;
    contentBase64: string;
    filename?: string;
  }): Promise<{ id: string; sha256: string; replayed: boolean }> {
    return this.send(
      "POST",
      `/api/v1/organizations/${input.organizationId}/workspaces/${input.workspaceId}/projects/${input.projectId}/ingestions`,
      {
        sessionId: input.sessionId,
        mediaType: input.mediaType,
        contentBase64: input.contentBase64,
        ...(input.filename ? { filename: input.filename } : {}),
      },
      { "idempotency-key": input.idempotencyKey },
    );
  }

  importJsonl(input: {
    organizationId: string;
    workspaceId: string;
    projectId: string;
    document: string;
  }): Promise<{ count: number }> {
    return this.send(
      "POST",
      `/api/v1/organizations/${input.organizationId}/workspaces/${input.workspaceId}/projects/${input.projectId}/imports/jsonl`,
      { document: input.document },
    );
  }

  listSessions(input: {
    organizationId: string;
    workspaceId: string;
    projectId: string;
  }): Promise<{ items: readonly { id: string }[] }> {
    return this.send(
      "GET",
      `/api/v1/organizations/${input.organizationId}/workspaces/${input.workspaceId}/projects/${input.projectId}/sessions`,
    );
  }

  private async send<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...(body ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const payload = (await response.json()) as { error?: string };
    if (!response.ok) {
      throw new BrainRequestError(
        response.status,
        payload.error ?? "request_failed",
      );
    }
    return payload as T;
  }
}
