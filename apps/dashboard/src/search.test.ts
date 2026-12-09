import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createDashboardServer } from "./server.js";
import {
  loadSearch,
  parseSearchBody,
  parseSearchRequest,
  readApiKey,
  renderSearch,
} from "./search.js";

const organizationId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const projectId = "33333333-3333-4333-8333-333333333333";

describe("readApiKey", () => {
  it("treats a blank value as not configured", () => {
    expect(readApiKey(undefined)).toBeNull();
    expect(readApiKey("  ")).toBeNull();
  });

  it("rejects a key that contains whitespace", () => {
    expect(() => readApiKey("bad key")).toThrow("dashboard_api_key_invalid");
  });
});

describe("parseSearchRequest", () => {
  it("stays empty until the form is filled", () => {
    expect(parseSearchRequest(new URLSearchParams())).toBe("empty");
  });

  it("rejects a query without a project address", () => {
    expect(parseSearchRequest(new URLSearchParams("q=hello"))).toBe("invalid");
  });
});

describe("parseSearchBody", () => {
  it("keeps the cited statement and drops other keys", () => {
    const parsed = parseSearchBody({
      items: [
        {
          statement: "a <script> fact",
          layer: "semantic",
          epistemicStatus: "extracted",
          citation: {
            sha256: "ab".repeat(32),
            databaseUrl: "postgres://secret",
          },
          apiKey: "super-secret-key",
        },
      ],
      nextCursor: "cursor-1",
    });
    expect(parsed?.items).toEqual([
      {
        statement: "a <script> fact",
        layer: "semantic",
        epistemicStatus: "extracted",
        sha256: "ab".repeat(32),
      },
    ]);
    expect(parsed?.more).toBe(true);
    expect(JSON.stringify(parsed)).not.toContain("secret");
  });
});

describe("search page", () => {
  it("does not call the API or print the key when search is unconfigured", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      apiKey: null,
      fetchImpl: () => Promise.reject(new Error("should_not_run")),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/search?q=hello`,
      );
      const html = await response.text();
      expect(html).toContain("Search is not configured");
      expect(html).not.toContain("should_not_run");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("sends the bearer and escapes the statement", async () => {
    const key = "super-secret-key";
    let authorization = "";
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      apiKey: key,
      fetchImpl: (_input, init) => {
        authorization = new Headers(init?.headers).get("authorization") ?? "";
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  statement: "gap <script>alert(1)</script>",
                  layer: "semantic",
                  epistemicStatus: "extracted",
                  citation: { sha256: "cd".repeat(32) },
                },
              ],
              nextCursor: null,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
        );
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/search?organizationId=${organizationId}&workspaceId=${workspaceId}&projectId=${projectId}&q=fact`,
      );
      const html = await response.text();
      expect(authorization).toBe(`Bearer ${key}`);
      expect(html).toContain("&lt;script&gt;");
      expect(html).not.toContain(key);
      expect(html).not.toContain("<script");
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});

describe("loadSearch", () => {
  it("uses a fixed denial for 401 and does not return the body", async () => {
    const model = await loadSearch(
      new URL("http://api:4000"),
      {
        organizationId,
        workspaceId,
        projectId,
        q: "fact",
      },
      "super-secret-key",
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              error: "unauthorized",
              token: "super-secret-key",
            }),
            {
              status: 401,
            },
          ),
        ),
    );
    expect(model).toEqual({ kind: "denied" });
    expect(JSON.stringify(model)).not.toContain("super-secret-key");
  });
});

describe("renderSearch", () => {
  it("uses a fixed sentence when search cannot be read", () => {
    const html = renderSearch({ kind: "unreadable" });
    expect(html).toContain("Search could not be read");
    expect(html).not.toContain("Error");
  });
});
