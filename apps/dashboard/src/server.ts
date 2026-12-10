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
import {
  clearSessionCookie,
  issueSession,
  lockedPage,
  loginPage,
  passwordMatches,
  readForm,
  readSessionCookie,
  requestIsSecure,
  sameOriginPost,
  sessionCookie,
  sessionValid,
  type DashboardAuth,
} from "./gate.js";
import {
  createApiKey,
  parseKeyRequest,
  renderKeys,
  type KeyAdmin,
  type KeyPage,
} from "./keys.js";

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;

export interface DashboardOptions {
  readonly origin: URL;
  readonly apiKey?: string | null;
  readonly fetchImpl?: typeof fetch;
  readonly requireLogin?: boolean;
  readonly auth?: DashboardAuth | null;
  readonly keyAdmin?: KeyAdmin | null;
}

export function createDashboardServer(options: DashboardOptions): Server {
  return createServer((request, response) => {
    void route(options, request, response).catch(() => {
      if (response.headersSent) return;
      response.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      response.end("error");
    });
  });
}

async function route(
  options: DashboardOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const path = (request.url ?? "/").split("?")[0] ?? "/";
  const method = request.method ?? "GET";
  if (method === "GET" && path === "/health/live") {
    response.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
    });
    response.end(JSON.stringify({ status: "live" }));
    return;
  }
  if (options.requireLogin && !options.auth) {
    response.writeHead(401, HEADERS);
    response.end(lockedPage());
    return;
  }
  const signedIn = options.auth
    ? sessionValid(
        readSessionCookie(request.headers.cookie),
        options.auth.sessionSecret,
      )
    : false;
  if (method === "GET" && path === "/login") {
    if (signedIn) {
      redirect(response, "/");
      return;
    }
    response.writeHead(200, HEADERS);
    response.end(loginPage(false));
    return;
  }
  if (method === "POST" && path === "/login") {
    await signIn(options, request, response);
    return;
  }
  if (method === "POST" && path === "/logout") {
    if (!sameOriginPost(request)) {
      response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      response.end("forbidden");
      return;
    }
    response.writeHead(303, {
      location: "/login",
      "set-cookie": clearSessionCookie(requestIsSecure(request)),
    });
    response.end();
    return;
  }
  if (options.requireLogin && !signedIn) {
    if (method !== "GET") {
      response.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      response.end("unauthorized");
      return;
    }
    response.writeHead(200, HEADERS);
    response.end(loginPage(false));
    return;
  }
  if (method === "GET" && path === "/search") {
    await renderSearchPage(options, request, response);
    return;
  }
  if (method === "GET" && path === "/snapshots") {
    await renderSnapshotPage(options, request, response);
    return;
  }
  if (path === "/keys") {
    if (!signedIn) {
      response.writeHead(401, HEADERS);
      response.end(loginPage(false));
      return;
    }
    if (method === "GET") {
      response.writeHead(200, HEADERS);
      response.end(
        renderKeys(
          options.keyAdmin
            ? { kind: "form", message: null }
            : { kind: "unconfigured" },
        ),
      );
      return;
    }
    if (method === "POST") {
      await createKey(options, request, response);
      return;
    }
  }
  if (method !== "GET") {
    response.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
    response.end("method_not_allowed");
    return;
  }
  if (path !== "/") {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("not_found");
    return;
  }
  await render(options, response);
}

function redirect(response: ServerResponse, location: string): void {
  response.writeHead(303, { location });
  response.end();
}

async function signIn(
  options: DashboardOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!options.auth || !sameOriginPost(request)) {
    response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    response.end("forbidden");
    return;
  }
  const form = await readForm(request);
  const password = form === "too_large" ? "" : (form.get("password") ?? "");
  if (!passwordMatches(password, options.auth.password)) {
    response.writeHead(401, HEADERS);
    response.end(loginPage(true));
    return;
  }
  const token = issueSession(options.auth.sessionSecret);
  response.writeHead(303, {
    location: "/",
    "set-cookie": sessionCookie(token, requestIsSecure(request)),
  });
  response.end();
}

async function createKey(
  options: DashboardOptions,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (!sameOriginPost(request)) {
    response.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
    response.end("forbidden");
    return;
  }
  let model: KeyPage;
  if (!options.keyAdmin) {
    model = { kind: "unconfigured" };
  } else {
    const form = await readForm(request);
    const parsed = form === "too_large" ? "invalid" : parseKeyRequest(form);
    if (parsed === "invalid") {
      model = {
        kind: "form",
        message: "The key name or scopes are not valid.",
      };
    } else {
      try {
        const created = await createApiKey(
          options.origin,
          options.keyAdmin,
          parsed,
          options.fetchImpl ?? fetch,
        );
        model = created
          ? { kind: "created", name: created.name, secret: created.secret }
          : { kind: "form", message: "The key was not created." };
      } catch {
        model = { kind: "form", message: "The key was not created." };
      }
    }
  }
  if (response.headersSent) return;
  response.writeHead(200, HEADERS);
  response.end(renderKeys(model));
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
  const params = new URL(request.url ?? "/search", "http://dashboard.local")
    .searchParams;
  const fields = {
    organizationId: params.get("organizationId") ?? "",
    workspaceId: params.get("workspaceId") ?? "",
    projectId: params.get("projectId") ?? "",
    q: params.get("q") ?? "",
  };
  try {
    const key = options.apiKey ?? null;
    if (!key) {
      model = { kind: "unconfigured" };
    } else {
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
  response.end(renderSearch(model, fields));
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
  const params = new URL(request.url ?? "/snapshots", "http://dashboard.local")
    .searchParams;
  const fields = {
    organizationId: params.get("organizationId") ?? "",
    workspaceId: params.get("workspaceId") ?? "",
    projectId: params.get("projectId") ?? "",
  };
  try {
    const key = options.apiKey ?? null;
    if (!key) {
      model = { kind: "unconfigured" };
    } else {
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
  response.end(renderSnapshots(model, fields));
}
