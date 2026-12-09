import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { BODY_CAP, readCapped } from "./load.js";
import { createDashboardServer } from "./server.js";
import {
  SNAPSHOT_BODY_CAP,
  loadSnapshots,
  parseSnapshotDiff,
  parseSnapshotList,
  parseSnapshotRequest,
  renderSnapshots,
} from "./snapshots.js";

const organizationId = "11111111-1111-4111-8111-111111111111";
const workspaceId = "22222222-2222-4222-8222-222222222222";
const projectId = "33333333-3333-4333-8333-333333333333";
const snapshotId = "44444444-4444-4444-8444-444444444444";
const createdAt = "2026-12-08T21:00:00.000Z";
const git = "ab".repeat(20);

function listBody(): string {
  return JSON.stringify({
    items: [
      {
        id: snapshotId,
        projectId,
        scanRunId: "55555555-5555-4555-8555-555555555555",
        gitCommit: git,
        createdAt,
        rootPath: "/secret/root",
      },
    ],
    nextCursor: null,
  });
}

describe("parseSnapshotRequest", () => {
  it("stays empty until the form is filled", () => {
    expect(parseSnapshotRequest(new URLSearchParams())).toBe("empty");
  });

  it("rejects a snapshot id that is not a UUID", () => {
    const params = new URLSearchParams({
      organizationId,
      workspaceId,
      projectId,
      snapshotId: "../diff",
    });
    expect(parseSnapshotRequest(params)).toBe("invalid");
  });
});

describe("parseSnapshotList", () => {
  it("keeps id, time, and git commit and drops other keys", () => {
    const parsed = parseSnapshotList(JSON.parse(listBody()) as unknown);
    expect(parsed).toEqual({
      items: [{ id: snapshotId, createdAt, gitCommit: git }],
      nextCursor: null,
    });
    expect(JSON.stringify(parsed)).not.toContain("secret");
    expect(JSON.stringify(parsed)).not.toContain("scanRunId");
  });
});

describe("parseSnapshotDiff", () => {
  it("rejects a path the screen will not render", () => {
    expect(
      parseSnapshotDiff({
        added: ["../secret"],
        modified: [],
        deleted: [],
      }),
    ).toBeNull();
    expect(
      parseSnapshotDiff({
        added: ["src/a\nb.ts"],
        modified: [],
        deleted: [],
      }),
    ).toBeNull();
  });

  it("keeps a relative path and drops other keys", () => {
    const parsed = parseSnapshotDiff({
      added: ["src/main.ts"],
      modified: [],
      deleted: [],
      rootPath: "/secret/root",
    });
    expect(parsed).toEqual({
      added: ["src/main.ts"],
      modified: [],
      deleted: [],
    });
    expect(JSON.stringify(parsed)).not.toContain("secret");
  });
});

describe("readCapped", () => {
  it("keeps the default cap at 64KiB", async () => {
    const response = new Response("ok", {
      headers: { "content-length": String(BODY_CAP + 1) },
    });
    expect(await readCapped(response)).toBeNull();
  });

  it("accepts a snapshot body between the two caps", async () => {
    const payload = "x".repeat(BODY_CAP + 1);
    const response = new Response(payload, {
      headers: { "content-length": String(payload.length) },
    });
    expect(payload.length).toBeLessThan(SNAPSHOT_BODY_CAP);
    expect(await readCapped(response, SNAPSHOT_BODY_CAP)).toBe(payload);
  });
});

describe("snapshots page", () => {
  it("does not call the API or print the key when snapshots are unconfigured", async () => {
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
        `http://127.0.0.1:${address.port}/snapshots?organizationId=${organizationId}`,
      );
      const html = await response.text();
      expect(html).toContain("Snapshots are not configured");
      expect(html).not.toContain("should_not_run");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("does not call the API when the snapshot id is not a UUID", async () => {
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      apiKey: "super-secret-key",
      fetchImpl: () => Promise.reject(new Error("should_not_run")),
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/snapshots?organizationId=${organizationId}&workspaceId=${workspaceId}&projectId=${projectId}&snapshotId=../x`,
      );
      const html = await response.text();
      expect(html).toContain("not valid");
      expect(html).not.toContain("should_not_run");
      expect(html).not.toContain("super-secret-key");
    } finally {
      server.close();
      await once(server, "close");
    }
  });

  it("sends the bearer and escapes a path", async () => {
    const key = "super-secret-key";
    const seen: string[] = [];
    const server = createDashboardServer({
      origin: new URL("http://api:4000"),
      apiKey: key,
      fetchImpl: (input, init) => {
        seen.push(String(input));
        const authorization = new Headers(init?.headers).get("authorization");
        expect(authorization).toBe(`Bearer ${key}`);
        const url = String(input);
        if (url.endsWith("/diff")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                added: ["src/<script>.ts"],
                modified: [],
                deleted: [],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response(listBody(), { status: 200 }));
      },
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/snapshots?organizationId=${organizationId}&workspaceId=${workspaceId}&projectId=${projectId}&snapshotId=${snapshotId}`,
      );
      const html = await response.text();
      expect(seen).toHaveLength(2);
      expect(html).toContain("&lt;script&gt;");
      expect(html).not.toContain("<script");
      expect(html).not.toContain(key);
      expect(html).not.toContain("/secret/root");
      expect(html).toContain(git);
    } finally {
      server.close();
      await once(server, "close");
    }
  });
});

describe("loadSnapshots", () => {
  const query = {
    organizationId,
    workspaceId,
    projectId,
    snapshotId,
    cursor: null,
  };

  it("uses a fixed denial and does not return the body", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      query,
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

  it("uses a fixed sentence when the project is missing", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      { ...query, snapshotId: null },
      "super-secret-key",
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({ error: "scope_not_found", token: "leak" }),
            {
              status: 404,
            },
          ),
        ),
    );
    expect(model).toEqual({ kind: "missing" });
    expect(JSON.stringify(model)).not.toContain("leak");
  });

  it("keeps the list when the snapshot diff is missing", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      query,
      "key",
      (input) => {
        const url = String(input);
        if (url.endsWith("/diff")) {
          return Promise.resolve(
            new Response(JSON.stringify({ error: "scope_not_found" }), {
              status: 404,
            }),
          );
        }
        return Promise.resolve(new Response(listBody(), { status: 200 }));
      },
    );
    expect(model.kind).toBe("list");
    if (model.kind !== "list") return;
    expect(model.diff).toEqual({ kind: "missing" });
    expect(model.items).toHaveLength(1);
  });

  it("does not render a rejected path", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      query,
      "key",
      (input) => {
        if (String(input).endsWith("/diff")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                added: ["../secret"],
                modified: [],
                deleted: [],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response(listBody(), { status: 200 }));
      },
    );
    expect(model.kind).toBe("list");
    if (model.kind !== "list") return;
    expect(model.diff).toEqual({ kind: "unreadable" });
    expect(JSON.stringify(model)).not.toContain("secret");
  });

  it("treats an oversized diff as unreadable", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      query,
      "key",
      (input) => {
        if (String(input).endsWith("/diff")) {
          return Promise.resolve(
            new Response("{}", {
              status: 200,
              headers: { "content-length": String(SNAPSHOT_BODY_CAP + 1) },
            }),
          );
        }
        return Promise.resolve(new Response(listBody(), { status: 200 }));
      },
    );
    expect(model.kind).toBe("list");
    if (model.kind !== "list") return;
    expect(model.diff).toEqual({ kind: "unreadable" });
  });

  it("does not include the thrown message when the API cannot be reached", async () => {
    const model = await loadSnapshots(
      new URL("http://api:4000"),
      query,
      "key",
      () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.8")),
    );
    expect(model).toEqual({ kind: "unreadable" });
    expect(JSON.stringify(model)).not.toContain("ECONNREFUSED");
  });
});

describe("renderSnapshots", () => {
  it("uses a fixed sentence when snapshots cannot be read", () => {
    const html = renderSnapshots({ kind: "unreadable" });
    expect(html).toContain("Snapshots could not be read");
    expect(html).not.toContain("Error");
  });

  it("uses a fixed sentence when the diff cannot be read", () => {
    const html = renderSnapshots({
      kind: "list",
      query: {
        organizationId,
        workspaceId,
        projectId,
        snapshotId,
        cursor: null,
      },
      items: [],
      nextCursor: null,
      diff: { kind: "unreadable" },
    });
    expect(html).toContain("The diff could not be read");
    expect(html).toContain("No snapshots");
  });
});
