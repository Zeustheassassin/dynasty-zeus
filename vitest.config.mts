import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: { tsconfigPaths: true },
  test: {
    environment: "jsdom",
    include: ["**/__tests__/**/*.{ts,tsx}", "**/*.{test,spec}.{ts,tsx}"],
    // __tests__/fixtures holds shared test data and helpers, not tests. .claude/ holds session worktrees (a full copy
    // of the repo each): without it a leftover worktree doubles every run.
    exclude: ["node_modules", ".next", ".claude/**", "**/__tests__/fixtures/**"],
    // The first test of a file pays for importing its module (a cron route pulls in the whole model). In the full
    // run of 400 files that import alone passed the default 5 s for three tests that pass in under a second alone
    // (R18, 2026-12-03); 20 s leaves room without hiding a hung test.
    testTimeout: 20_000,
  },
});
