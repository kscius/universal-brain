import { describe, expect, it } from "vitest";
import { loadPage } from "./load.js";

const origin = new URL("http://api:4000");

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("loadPage", () => {
  it("returns unreachable when live cannot be read", async () => {
    const page = await loadPage(origin, () =>
      Promise.reject(new Error("down")),
    );
    expect(page).toEqual({ kind: "unreachable" });
  });

  it("keeps a 503 readiness body and drops unknown service keys", async () => {
    const page = await loadPage(origin, (input) => {
      const url = String(input);
      if (url.endsWith("/health/live")) {
        return Promise.resolve(jsonResponse(200, { status: "live" }));
      }
      if (url.endsWith("/health/ready")) {
        return Promise.resolve(
          jsonResponse(503, {
            status: "not_ready",
            checks: { postgres: "fail", pgvector: "ok", redis: "ok" },
            databaseUrl: "postgres://user:secret@postgres/db",
          }),
        );
      }
      if (url.endsWith("/api/v1/providers")) {
        return Promise.resolve(jsonResponse(200, { providers: [] }));
      }
      return Promise.resolve(
        jsonResponse(200, {
          name: "universal-brain",
          version: "0.1.0",
          milestone: "M5",
          llmProviders: [],
          databaseUrl: "postgres://user:secret@postgres/db",
        }),
      );
    });
    expect(page.kind).toBe("status");
    if (page.kind !== "status") return;
    expect(page.ready).toEqual({
      status: "not_ready",
      postgres: "fail",
      pgvector: "ok",
      redis: "ok",
    });
    expect(page.service).toEqual({
      name: "universal-brain",
      version: "0.1.0",
      milestone: "M5",
      providers: [],
    });
    expect(JSON.stringify(page)).not.toContain("secret");
  });
});
