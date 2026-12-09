import { describe, expect, it } from "vitest";
import { apiUrl, parseApiOrigin } from "./origin.js";

describe("parseApiOrigin", () => {
  it("accepts an http origin with no path", () => {
    const url = parseApiOrigin("http://api:4000");
    expect(apiUrl(url, "/health/live").href).toBe(
      "http://api:4000/health/live",
    );
  });

  it("rejects userinfo, a query, and a non-http scheme", () => {
    expect(() => parseApiOrigin("http://user:secret@api:4000")).toThrow(
      "api_origin_invalid",
    );
    expect(() => parseApiOrigin("http://api:4000/?q=1")).toThrow(
      "api_origin_invalid",
    );
    expect(() => parseApiOrigin("file:///tmp/api")).toThrow(
      "api_origin_invalid",
    );
  });
});
