import { describe, expect, it } from "vitest";
import { BrainRequestError, UniversalBrainClient } from "./index.js";

describe("universal brain client", () => {
  it("sends the key and idempotency header without putting the key in the body", async () => {
    let seen: { authorization?: string; body?: string; idempotency?: string } =
      {};
    const client = new UniversalBrainClient({
      baseUrl: "http://127.0.0.1:4000",
      apiKey: "ub_client_test_key",
      fetchImpl: async (_url, init) => {
        const headers = new Headers(init?.headers);
        seen = {
          authorization: headers.get("authorization") ?? undefined,
          idempotency: headers.get("idempotency-key") ?? undefined,
          body: typeof init?.body === "string" ? init.body : undefined,
        };
        return new Response(
          JSON.stringify({ id: "1", sha256: "abc", replayed: false }),
          {
            status: 201,
          },
        );
      },
    });
    const result = await client.ingest({
      organizationId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      projectId: "33333333-3333-4333-8333-333333333333",
      sessionId: "44444444-4444-4444-8444-444444444444",
      idempotencyKey: "event-1",
      mediaType: "text/plain",
      contentBase64: "aGVsbG8=",
    });
    expect(result.id).toBe("1");
    expect(seen.authorization).toBe("Bearer ub_client_test_key");
    expect(seen.idempotency).toBe("event-1");
    expect(seen.body).not.toContain("ub_client_test_key");
  });

  it("surfaces the server error code", async () => {
    const client = new UniversalBrainClient({
      baseUrl: "http://127.0.0.1:4000/",
      apiKey: "ub_client_test_key",
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
    });
    await expect(
      client.listSessions({
        organizationId: "11111111-1111-4111-8111-111111111111",
        workspaceId: "22222222-2222-4222-8222-222222222222",
        projectId: "33333333-3333-4333-8333-333333333333",
      }),
    ).rejects.toBeInstanceOf(BrainRequestError);
  });
});
