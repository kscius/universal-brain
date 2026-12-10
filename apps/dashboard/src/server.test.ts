import { once } from "node:events";
import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createDashboardServer } from "./server.js";

const auth = {
  password: "correct-horse-battery",
  sessionSecret: "session-secret-value-0001",
};

describe("createDashboardServer", () => {
  it("answers liveness without calling the API", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      fetchImpl: () => Promise.reject(new Error("should_not_run")),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const live = await fetch(`http://127.0.0.1:${address.port}/health/live`);
      expect(live.status).toBe(200);
      expect(await live.json()).toEqual({ status: "live" });
      const page = await fetch(`http://127.0.0.1:${address.port}/`);
      expect(page.status).toBe(503);
      const html = await page.text();
      expect(html).toContain("could not be read");
      expect(html).not.toContain("should_not_run");
      expect(html).not.toContain("<script");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("hides status, search, and snapshots until the password is accepted", async () => {
    let calls = 0;
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      requireLogin: true,
      auth,
      apiKey: "ub_read-key",
      fetchImpl: () => {
        calls += 1;
        return Promise.reject(new Error("should_not_run"));
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const anon = await fetch(`${base}/`);
      const html = await anon.text();
      expect(anon.status).toBe(200);
      expect(html).toContain("Sign in to continue");
      expect(html).not.toContain("reports ready");
      expect(html).not.toContain("Search");
      expect(html).not.toContain("Snapshots");
      expect(calls).toBe(0);
      const denied = await fetch(`${base}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
        },
        body: "password=wrong-password-value",
        redirect: "manual",
      });
      expect(denied.status).toBe(401);
      expect(await denied.text()).not.toContain("ub_");
      const accepted = await fetch(`${base}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
        },
        body: "password=correct-horse-battery",
        redirect: "manual",
      });
      expect(accepted.status).toBe(303);
      const cookie = accepted.headers.get("set-cookie") ?? "";
      expect(cookie).toContain("HttpOnly");
      expect(cookie).not.toContain("correct-horse");
      const home = await fetch(`${base}/`, { headers: { cookie } });
      expect(home.status).toBe(503);
      expect(await home.text()).toContain("could not be read");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("creates a key only for a signed-in session and shows the secret once", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      requireLogin: true,
      auth,
      keyAdmin: {
        apiKey: "ub_admin-key",
        organizationId: "11111111-1111-4111-8111-111111111111",
      },
      fetchImpl: (input, init) => {
        expect(String(input)).toBe(
          "http://api:4000/api/v1/organizations/11111111-1111-4111-8111-111111111111/keys",
        );
        expect(init?.headers).toMatchObject({
          authorization: "Bearer ub_admin-key",
        });
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: "cursor",
              apiKey: "ub_created-secret-value",
            }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
        );
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const blocked = await fetch(`${base}/keys`, { method: "POST" });
      expect(blocked.status).toBe(401);
      expect(await blocked.text()).not.toContain("ub_created");
      const accepted = await fetch(`${base}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
        },
        body: "password=correct-horse-battery",
        redirect: "manual",
      });
      const cookie = accepted.headers.get("set-cookie") ?? "";
      const created = await fetch(`${base}/keys`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
          cookie,
        },
        body: "name=cursor&scopes=read&scopes=ingest",
      });
      const html = await created.text();
      expect(created.status).toBe(200);
      expect(html).toContain("ub_created-secret-value");
      expect(html).not.toContain("ub_admin-key");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("accepts a same-origin form post when the browser sends Origin null", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      requireLogin: true,
      auth,
      fetchImpl: () => Promise.reject(new Error("should_not_run")),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const accepted = await postForm(address.port, {
        origin: "null",
        "sec-fetch-site": "same-origin",
        body: "password=correct-horse-battery",
      });
      expect(accepted.status).toBe(303);
      expect(accepted.setCookie).toContain("ub_session=");
      const crossSite = await postForm(address.port, {
        origin: "null",
        "sec-fetch-site": "cross-site",
        body: "password=correct-horse-battery",
      });
      expect(crossSite.status).toBe(403);
      expect(crossSite.body).toBe("forbidden");
      const forged = await postForm(address.port, {
        origin: "https://evil.example",
        "sec-fetch-site": "same-origin",
        body: "password=correct-horse-battery",
      });
      expect(forged.status).toBe(403);
      expect(forged.body).toBe("forbidden");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("shows system capture gaps to a signed-in session and creates a connection key", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      requireLogin: true,
      auth,
      apiKey: "ub_read-key",
      keyAdmin: {
        apiKey: "ub_admin-key",
        organizationId: "11111111-1111-4111-8111-111111111111",
      },
      scope: {
        organizationId: "11111111-1111-4111-8111-111111111111",
        workspaceId: "22222222-2222-4222-8222-222222222222",
        projectId: "33333333-3333-4333-8333-333333333333",
      },
      fetchImpl: (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/v1/providers")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                providers: [
                  {
                    id: "cursor",
                    supported: false,
                    liveEventStream: "none",
                    historicalImport: false,
                    attachments: false,
                    fileChanges: false,
                    gap: "No verified Cursor history interface is implemented.",
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith("/api/v1")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                name: "universal-brain",
                version: "0.1.0",
                milestone: "M6",
                llmProviders: [
                  { id: "cursor", product: "Cursor", configured: true },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        if (
          url.endsWith("/agents?limit=20") ||
          url.endsWith("/sessions?limit=20") ||
          url.endsWith("/projects?limit=20")
        ) {
          return Promise.resolve(
            new Response(JSON.stringify({ items: [], nextCursor: null }), {
              status: 200,
            }),
          );
        }
        expect(url).toBe(
          "http://api:4000/api/v1/organizations/11111111-1111-4111-8111-111111111111/keys",
        );
        expect(init?.body).toBe(
          JSON.stringify({ name: "cursor", scopes: ["read", "ingest"] }),
        );
        return Promise.resolve(
          new Response(
            JSON.stringify({
              name: "cursor",
              apiKey: "ub_created-secret-value",
            }),
            { status: 201 },
          ),
        );
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    try {
      const anon = await fetch(`${base}/systems`);
      expect(anon.status).toBe(200);
      expect(await anon.text()).toContain("Sign in to continue");
      const accepted = await fetch(`${base}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
        },
        body: "password=correct-horse-battery",
        redirect: "manual",
      });
      const cookie = accepted.headers.get("set-cookie") ?? "";
      const page = await fetch(`${base}/systems`, { headers: { cookie } });
      const html = await page.text();
      expect(page.status).toBe(200);
      expect(html).toContain("No verified Cursor history");
      expect(html).not.toContain("ub_read-key");
      expect(html).not.toContain("ub_admin-key");
      const created = await fetch(`${base}/systems`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          origin: base,
          cookie,
        },
        body: "provider=cursor",
      });
      const createdHtml = await created.text();
      expect(created.status).toBe(200);
      expect(createdHtml).toContain("ub_created-secret-value");
      expect(createdHtml).not.toContain("ub_admin-key");
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});

function postForm(
  port: number,
  input: {
    readonly origin: string;
    readonly "sec-fetch-site": string;
    readonly body: string;
  },
): Promise<{ status: number; body: string; setCookie: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path: "/login",
        method: "POST",
        headers: {
          host: "127.0.0.1",
          "content-type": "application/x-www-form-urlencoded",
          origin: input.origin,
          "sec-fetch-site": input["sec-fetch-site"],
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const setCookie = response.headers["set-cookie"];
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            setCookie: Array.isArray(setCookie)
              ? setCookie.join("; ")
              : (setCookie ?? ""),
          });
        });
      },
    );
    req.on("error", reject);
    req.end(input.body);
  });
}
