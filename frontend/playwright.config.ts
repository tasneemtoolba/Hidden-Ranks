import { defineConfig } from "@playwright/test";

// Local end-to-end game: needs `npm run node:local` (repo root) running on :8545.
// The dev server (local mode) is started automatically. VIEWPORT=390x844 checks the mobile layout.
const [width, height] = (process.env.VIEWPORT ?? "1440x900").split("x").map(Number);

export default defineConfig({
  testDir: "e2e",
  timeout: 180_000,
  expect: { timeout: 30_000 },
  use: { baseURL: "http://localhost:5173", trace: "retain-on-failure", viewport: { width, height } },
  webServer: {
    command: "npm run dev:local -- --port 5173 --strictPort",
    url: "http://localhost:5173",
    reuseExistingServer: true,
  },
});
