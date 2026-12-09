import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createDashboardServer } from "./server.js";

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
});
