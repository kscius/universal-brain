import { describe, expect, it, vi } from "vitest";
import type { ReadinessReport } from "@universal-brain/database";
import { DependenciesNotReadyError, runWorker } from "./worker.js";

const ready: ReadinessReport = {
  status: "ready",
  checks: { postgres: "ok", pgvector: "ok", redis: "ok" },
};

describe("runWorker", () => {
  it("returns when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await runWorker({
      check: async () => ready,
      intervalMs: 5_000,
      onDegraded: () => undefined,
      signal: controller.signal,
    });
  });

  it("dispatches once before an already-aborted loop", async () => {
    const controller = new AbortController();
    controller.abort();
    let calls = 0;
    await runWorker({
      check: async () => ready,
      intervalMs: 5_000,
      onDegraded: () => undefined,
      dispatch: async () => {
        calls += 1;
      },
      signal: controller.signal,
    });
    expect(calls).toBe(1);
  });

  it("fails closed when the first connectivity check is not ready", async () => {
    const controller = new AbortController();
    await expect(
      runWorker({
        check: async () => ({
          status: "not_ready",
          checks: { postgres: "fail", pgvector: "fail", redis: "fail" },
        }),
        intervalMs: 5_000,
        onDegraded: () => undefined,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(DependenciesNotReadyError);
  });

  it("reports a later failed check and keeps the loop running", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const seen: ReadinessReport[] = [];
      let calls = 0;
      const pending = runWorker({
        check: async () => {
          calls += 1;
          if (calls === 1) return ready;
          return {
            status: "not_ready",
            checks: { postgres: "ok", pgvector: "ok", redis: "fail" },
          };
        },
        intervalMs: 5_000,
        onDegraded: (report) => {
          seen.push(report);
        },
        signal: controller.signal,
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(calls).toBe(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen[0]?.checks.redis).toBe("fail");
      expect(calls).toBe(2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(calls).toBe(3);
      expect(seen).toHaveLength(2);
      controller.abort();
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });
});
