// External-trial browser regression (see e2e-trial/stack.mjs). The test starts its own PostgreSQL,
// provider stand-ins, Fastify entry and frontend build on 127.0.0.1, so there is no webServer here.
// Run: cd backend && npm run build && cd ../frontend && npm run e2e:trial
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-trial',
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  outputDir: './test-results/trial-artifacts',
  use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' },
});
