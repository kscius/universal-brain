import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: [
      "packages/**/*.test.ts",
      "apps/**/*.test.ts",
      "tests/**/*.test.ts",
    ],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
  resolve: {
    alias: {
      "@universal-brain/config": path.resolve("packages/config/src/index.ts"),
      "@universal-brain/database": path.resolve(
        "packages/database/src/index.ts",
      ),
    },
  },
});
