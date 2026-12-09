import { describe, expect, it } from "vitest";
import { extractRulesV1 } from "./extract.js";

const FACT_COUNT = 32;
const CEILING_MS = 250;

describe("extractRulesV1 regression ceiling", () => {
  it("projects 32 blank-separated facts inside 250ms", () => {
    const text = Array.from(
      { length: FACT_COUNT },
      (_, index) => `@fact item${index} | stores | value${index}`,
    ).join("\n\n");
    const started = performance.now();
    const records = extractRulesV1(text);
    const elapsed = performance.now() - started;
    expect(records).toHaveLength(FACT_COUNT);
    expect(elapsed).toBeLessThan(CEILING_MS);
  });
});
