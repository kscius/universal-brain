import { describe, expect, it } from "vitest";
import type { ClaimedOutbox } from "@universal-brain/domain";
import { dispatchOutbox } from "./dispatch.js";

function message(attempts: number): ClaimedOutbox {
  return {
    id: "88888888-8888-4888-8888-888888888888",
    type: "source.received",
    attempts,
    payload: {
      kind: "ingestion",
      ingestionId: "55555555-5555-4555-8555-555555555555",
      projectId: "33333333-3333-4333-8333-333333333333",
      sourceObjectId: "66666666-6666-4666-8666-666666666666",
      sha256: "a".repeat(64),
      eventId: "77777777-7777-4777-8777-777777777777",
    },
  };
}

describe("dispatchOutbox", () => {
  it("releases a claimed row when Redis publish fails", async () => {
    const pending: string[] = [];
    const counts = await dispatchOutbox(
      {
        async claimOutbox() {
          return [message(1)];
        },
        async markOutboxDispatched() {
          throw new Error("dispatch_unused");
        },
        async markOutboxPending(id) {
          pending.push(id);
        },
        async markOutboxDead() {
          throw new Error("dead_unused");
        },
      },
      async () => {
        throw new Error("redis_down");
      },
      10,
    );
    expect(counts).toEqual({ dispatched: 0, released: 1, dead: 0 });
    expect(pending).toEqual([message(1).id]);
  });

  it("marks the row dispatched on the next successful publish", async () => {
    const dispatched: string[] = [];
    const counts = await dispatchOutbox(
      {
        async claimOutbox() {
          return [message(2)];
        },
        async markOutboxDispatched(id) {
          dispatched.push(id);
        },
        async markOutboxPending() {
          throw new Error("pending_unused");
        },
        async markOutboxDead() {
          throw new Error("dead_unused");
        },
      },
      async () => undefined,
      10,
    );
    expect(counts.dispatched).toBe(1);
    expect(dispatched).toEqual([message(2).id]);
  });

  it("dead-letters a row after the attempt limit", async () => {
    const dead: string[] = [];
    const counts = await dispatchOutbox(
      {
        async claimOutbox() {
          return [message(5)];
        },
        async markOutboxDispatched() {
          throw new Error("dispatch_unused");
        },
        async markOutboxPending() {
          throw new Error("pending_unused");
        },
        async markOutboxDead(id) {
          dead.push(id);
        },
      },
      async () => {
        throw new Error("redis_down");
      },
      10,
    );
    expect(counts.dead).toBe(1);
    expect(dead).toHaveLength(1);
  });
});
