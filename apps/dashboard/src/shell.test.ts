import { describe, expect, it } from "vitest";
import { loginPage } from "./gate.js";
import { renderPage } from "./page.js";
import { renderSearch } from "./search.js";

describe("dashboard shell", () => {
  it("paints the sign-in page as a dark, labeled document", () => {
    const html = loginPage(false);
    expect(html).toContain("Sign in to continue");
    expect(html).toContain("Skip to content");
    expect(html).toContain("color-scheme: dark");
    expect(html).toContain('name="viewport"');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Search");
    expect(html).not.toContain("Snapshots");
  });

  it("keeps status inside the same shell", () => {
    const html = renderPage({ kind: "unreachable" });
    expect(html).toContain('href="/search"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("does not report the service as ready");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
  });

  it("does not leak the word Error through the search shell", () => {
    const html = renderSearch({ kind: "unreadable" });
    expect(html).toContain("Search could not be read");
    expect(html).not.toContain("Error");
  });
});
