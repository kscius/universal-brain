import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { loadPage } from "./load.js";
import { renderPage, type PageModel } from "./page.js";
import {
  loadSearch,
  parseSearchRequest,
  renderSearch,
  type SearchModel,
} from "./search.js";
import {
  loadSnapshots,
  parseSnapshotRequest,
  renderSnapshots,
  type SnapshotModel,
} from "./snapshots.js";

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;

export function createDashboardServer(options: {
  readonly origin: URL;
  readonly apiKey?: string | null;
  readonly fetchImpl?: typeof fetch;
}): Server {
  return createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0] ?? "/";
    if (request.method !== "GET") {
      response.writeHead(405, {
        "content-type": "text/plain; charset=utf-8",
      });
      response.end("method_not_allowed");
      return;
    }
    if (path === "/health/live") {
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
      });
      response.end(JSON.stringify({ status: "live" }));
      return;
    }
    if (path === "/search") {
      void renderSearchPage(options, request, response);
      return;
    }
    if (path === "/snapshots") {
      void renderSnapshotPage(options, request, response);
      return;
    }
    if (path !== "/") {
      response.writeHead(404, {
        "content-type": "text/plain; charset=utf-8",
      });
      response.end("not_found");
      return;
    }
    void render(options, response);
  });
}

async function render(
  options: { readonly origin: URL; readonly fetchImpl?: typeof fetch },
  response: ServerResponse,
): Promise<void> {
  let model: PageModel;
  try {
    model = await loadPage(options.origin, options.fetchImpl ?? fetch);
  } catch {
    model = { kind: "unreachable" };
  }
  if (response.headersSent) return;
  const status = model.kind === "unreachable" ? 503 : 200;
  response.writeHead(status, HEADERS);
  response.end(renderPage(model));
}

async function renderSearchPage(
  options: {
    readonly origin: URL;
    readonly apiKey?: string | null;
    readonly fetchImpl?: typeof fetch;
  },
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  let model: SearchModel;
  try {
    const key = options.apiKey ?? null;
    if (!key) {
      model = { kind: "unconfigured" };
    } else {
      const params = new URL(request.url ?? "/search", "http://dashboard.local")
        .searchParams;
      const parsed = parseSearchRequest(params);
      if (parsed === "empty") model = { kind: "form" };
      else if (parsed === "invalid") model = { kind: "invalid" };
      else {
        model = await loadSearch(
          options.origin,
          parsed,
          key,
          options.fetchImpl ?? fetch,
        );
      }
    }
  } catch {
    model = { kind: "unreadable" };
  }
  if (response.headersSent) return;
  response.writeHead(200, HEADERS);
  response.end(renderSearch(model));
}

async function renderSnapshotPage(
  options: {
    readonly origin: URL;
    readonly apiKey?: string | null;
    readonly fetchImpl?: typeof fetch;
  },
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  let model: SnapshotModel;
  try {
    const key = options.apiKey ?? null;
    if (!key) {
      model = { kind: "unconfigured" };
    } else {
      const params = new URL(
        request.url ?? "/snapshots",
        "http://dashboard.local",
      ).searchParams;
      const parsed = parseSnapshotRequest(params);
      if (parsed === "empty") model = { kind: "form" };
      else if (parsed === "invalid") model = { kind: "invalid" };
      else {
        model = await loadSnapshots(
          options.origin,
          parsed,
          key,
          options.fetchImpl ?? fetch,
        );
      }
    }
  } catch {
    model = { kind: "unreadable" };
  }
  if (response.headersSent) return;
  response.writeHead(200, HEADERS);
  response.end(renderSnapshots(model));
}
