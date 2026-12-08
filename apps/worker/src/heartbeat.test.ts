import { describe, expect, it } from "vitest";
import { isHeartbeatFresh } from "./heartbeat.js";

describe("isHeartbeatFresh", () => {
  it("accepts a heartbeat within two intervals and rejects stale or invalid values", () => {
    const intervalMs = 30_000;
    const now = 1_000_000;
    expect(isHeartbeatFresh(String(now), intervalMs, now)).toBe(true);
    expect(
      isHeartbeatFresh(String(now - intervalMs * 2), intervalMs, now),
    ).toBe(true);
    expect(
      isHeartbeatFresh(String(now - intervalMs * 2 - 1), intervalMs, now),
    ).toBe(false);
    expect(isHeartbeatFresh("not-a-timestamp", intervalMs, now)).toBe(false);
    expect(isHeartbeatFresh("", intervalMs, now)).toBe(false);
  });
});
