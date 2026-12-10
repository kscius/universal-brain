import { createDashboardServer } from "./server.js";
import { parseApiOrigin } from "./origin.js";
import { readApiKey } from "./search.js";
import type { DashboardAuth } from "./gate.js";
import type { KeyAdmin } from "./keys.js";
import { readProjectScope } from "./systems.js";

function portFrom(raw: string | undefined): number {
  const value = Number(raw ?? "4002");
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error("dashboard_port_invalid");
  }
  return value;
}

function hostFrom(raw: string | undefined): string {
  const host = raw ?? "0.0.0.0";
  if (host !== "0.0.0.0" && host !== "127.0.0.1") {
    throw new Error("dashboard_host_invalid");
  }
  return host;
}

const origin = parseApiOrigin(
  process.env.API_ORIGIN ?? "http://127.0.0.1:4000",
);
const port = portFrom(process.env.DASHBOARD_PORT);
const host = hostFrom(process.env.DASHBOARD_HOST);
const server = createDashboardServer({
  origin,
  apiKey: readApiKey(process.env.DASHBOARD_API_KEY),
  requireLogin: process.env.DASHBOARD_REQUIRE_LOGIN === "true",
  auth: readAuth(),
  keyAdmin: readKeyAdmin(),
  scope: readProjectScope({
    organizationId: optional("DASHBOARD_ORGANIZATION_ID") ?? undefined,
    workspaceId: optional("DASHBOARD_WORKSPACE_ID") ?? undefined,
    projectId: optional("DASHBOARD_PROJECT_ID") ?? undefined,
  }),
});

function readAuth(): DashboardAuth | null {
  const password = optional("DASHBOARD_ADMIN_PASSWORD");
  const sessionSecret = optional("DASHBOARD_SESSION_SECRET");
  if (!password || !sessionSecret) return null;
  if (password.length < 12 || sessionSecret.length < 20) return null;
  if (/\s/.test(password) || /\s/.test(sessionSecret)) return null;
  return { password, sessionSecret };
}

function readKeyAdmin(): KeyAdmin | null {
  const apiKey = readApiKey(process.env.DASHBOARD_ADMIN_API_KEY);
  const organizationId = optional("DASHBOARD_ORGANIZATION_ID");
  if (!apiKey || !organizationId) return null;
  return { apiKey, organizationId };
}

function optional(name: string): string | null {
  const value = process.env[name]?.trim() ?? "";
  return value === "" ? null : value;
}

server.listen(port, host, () => {
  process.stdout.write(
    `${JSON.stringify({ level: "info", message: "dashboard_listening", port })}\n`,
  );
});

function stop(): void {
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGTERM", stop);
process.on("SIGINT", stop);
