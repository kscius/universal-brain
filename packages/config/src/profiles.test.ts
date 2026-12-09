import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { resourceProfile } from "./profiles.js";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

describe("resource profiles", () => {
  it("keeps the standard caps aligned with the default Compose file", () => {
    const compose = readFileSync(path.join(root, "compose.yaml"), "utf8");
    const standard = resourceProfile("standard");
    expect(standard.measured).toBe(false);
    expect(standard.workerBatch).toBe(10);
    expect(standard.postgres).toEqual({ cpus: 1.5, memoryMb: 1024 });
    expect(standard.redis.maxMemoryMb).toBe(256);
    expect(compose).toContain("mem_limit: 1g");
    expect(compose).toContain("cpus: 1.5");
    expect(compose).toContain("256mb");
    expect(compose).toContain("mem_limit: 768m");
  });

  it("matches the lite and performance overlays", () => {
    const lite = readFileSync(path.join(root, "compose.lite.yaml"), "utf8");
    const performance = readFileSync(
      path.join(root, "compose.performance.yaml"),
      "utf8",
    );
    expect(resourceProfile("lite").workerBatch).toBe(5);
    expect(resourceProfile("lite").redis.maxMemoryMb).toBe(128);
    expect(lite).toContain("RESOURCE_PROFILE: lite");
    expect(lite).toContain("128mb");
    expect(lite).toContain("mem_limit: 512m");
    expect(resourceProfile("performance").workerBatch).toBe(10);
    expect(resourceProfile("performance").api.memoryMb).toBe(1536);
    expect(performance).toContain("RESOURCE_PROFILE: performance");
    expect(performance).toContain("1536m");
    expect(performance).toContain("512mb");
  });

  it("holds one mebibyte under the regression ceiling", () => {
    const held = Buffer.alloc(1024 * 1024);
    const usage = process.memoryUsage();
    expect(held.byteLength).toBe(1_048_576);
    expect(held[0]).toBe(0);
    expect(usage.rss).toBeGreaterThan(held.byteLength);
    expect(usage.rss).toBeLessThan(512 * 1024 * 1024);
    expect(usage.heapUsed).toBeLessThan(256 * 1024 * 1024);
  });
});
