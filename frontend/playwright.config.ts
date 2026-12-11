// F6 E2E: 로컬 모의 서버(F4) + Astro 개발 서버(모의 서버로 넘기기). 실제 Drive·모델·Notion은 부르지 않는다.
// 실행: npm run e2e   (처음 한 번: npx playwright install chromium-headless-shell)
import { defineConfig, devices } from '@playwright/test';

const MOCK_PORT = Number(process.env['E2E_MOCK_PORT'] ?? 8797);
const WEB_PORT = Number(process.env['E2E_WEB_PORT'] ?? 4329);
const WEB = `http://127.0.0.1:${WEB_PORT}`;

export default defineConfig({
  testDir: './e2e',
  // 모의 서버는 작업을 메모리에 쌓으므로 순서대로 돌린다. 테스트마다 요청자를 달리해 서로 섞이지 않는다.
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  reporter: [['list']],
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: WEB,
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node mock/server.ts',
      env: { MOCK_PORT: String(MOCK_PORT) },
      port: MOCK_PORT,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // --ignore-lock: AI 도구 안에서 실행하면 Astro 7이 개발 서버를 스스로 뒤로 돌려(자동 background) Playwright가 놓친다.
      command: `npx astro dev --ignore-lock --host 127.0.0.1 --port ${WEB_PORT}`,
      env: {
        // Playwright에서 띄운 Astro만 .env의 F7 연결을 비우고 F6 모의 서버를 쓴다.
        SYNTHETIC_PROXY_TARGET: '',
        MOCK_PROXY_TARGET: `http://127.0.0.1:${MOCK_PORT}`,
        PUBLIC_API_BASE_URL: WEB,
        PUBLIC_POLL_MS: '300',
      },
      url: WEB,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
