import { defineConfig } from "vitest/config";

// Unit tests only; the browser end-to-end test in e2e/ runs with Playwright.
export default defineConfig({
  test: { include: ["src/**/*.test.ts"], environment: "node" },
});
