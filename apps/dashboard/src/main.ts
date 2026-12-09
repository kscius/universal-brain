import { createDashboardServer } from "./server.js";
import { parseApiOrigin } from "./origin.js";
import { readApiKey } from "./search.js";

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
});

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
