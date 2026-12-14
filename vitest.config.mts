import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const root = path.resolve(import.meta.dirname);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      // Match "@/..." only — never scoped packages such as @vercel/blob.
      { find: /^@\//, replacement: `${root}/` },
      // `server-only` throws outside React Server Components; tests run server code directly.
      { find: /^server-only$/, replacement: path.join(root, "tests/support/server-only.ts") },
    ],
  },
  test: {
    // Every test starts from fresh mocks and environment variables.
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          include: ["tests/unit/**/*.test.ts"],
          setupFiles: ["tests/support/setup-node.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          setupFiles: ["tests/support/setup-node.ts"],
          // Each file boots its own in-memory Postgres (PGlite); give it time on slow CI machines.
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
          name: "components",
          environment: "jsdom",
          include: ["tests/components/**/*.test.tsx"],
          setupFiles: ["tests/support/setup-dom.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      include: ["lib/**/*.ts", "app/api/**/*.ts", "app/collection/render/**/*.ts", "proxy.ts", "components/**/*.tsx"],
      exclude: ["lib/ai/openai-service.ts", "lib/ai/prompts.ts", "**/*.d.ts"],
      reporter: ["text-summary", "html", "lcov"],
      // Server and security code must stay well covered (CI fails below these).
      // UI code is exercised by the Playwright suite, which this report can't see.
      thresholds: {
        "proxy.ts": { lines: 100, branches: 100, functions: 100 },
        "lib/{auth,db,shelf,ai,cabinet,notebook}/**": { lines: 95, branches: 85, functions: 90 },
        "app/api/**": { lines: 90, branches: 75, functions: 90 },
        "app/collection/render/**": { lines: 100, branches: 80 },
      },
    },
  },
});
