import { describe, expect, it } from "vitest";
import { escapeHtml, renderPage, type PageModel } from "./page.js";

describe("escapeHtml", () => {
  it("escapes text and attribute characters", () => {
    expect(escapeHtml(`<script>"&'</script>`)).toBe(
      "&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;",
    );
  });
});

describe("renderPage", () => {
  it("does not call the API ready when the API cannot be read", () => {
    const html = renderPage({ kind: "unreachable" });
    expect(html).toContain("does not report the service as ready");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("reports ready");
  });

  it("escapes provider gap text", () => {
    const model: PageModel = {
      kind: "status",
      live: true,
      ready: {
        status: "not_ready",
        postgres: "fail",
        pgvector: "ok",
        redis: "ok",
      },
      service: {
        name: "universal-brain",
        version: "0.1.0",
        milestone: "M5",
        providers: [{ id: "openai", product: "OpenAI", configured: false }],
      },
      capabilities: [
        {
          id: "cursor",
          supported: false,
          liveEventStream: "none",
          historicalImport: false,
          attachments: false,
          fileChanges: false,
          gap: `gap <img alt="x">`,
        },
      ],
    };
    const html = renderPage(model);
    expect(html).toContain("reports not ready");
    expect(html).toContain("gap &lt;img alt=&quot;x&quot;&gt;");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
  });
});
