// F6 실측: 휴대폰 390×844, 데스크톱 1440×900에서 상태마다 스크린샷과 게슈탈트 측정값을 남긴다.
// 시계를 멈춰(page.clock) 자동 조회를 한 단계씩 진행시키므로 중간 상태(접수, 심사 중)도 고정해서 찍는다.
// 결과 폴더: 환경 변수 SHOTS_DIR, 없으면 test-results/f6-shots
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { measureScreen } from './measure.ts';

const OUT = resolve(process.env['SHOTS_DIR'] ?? 'test-results/f6-shots');
const POLL = 300;
const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
] as const;

interface Case {
  state: string;
  // 지금 할 일(채운 버튼) 개수: 기다리는 상태는 0
  primary: 0 | 1;
  reach(page: Page, requester: string): Promise<void>;
}

const verdict = (page: Page) => page.locator('[data-verdict] h2');

async function headers(page: Page, requester: string, scenario?: string): Promise<void> {
  await page.setExtraHTTPHeaders(scenario ? { 'x-mock-requester': requester, 'x-mock-scenario': scenario } : { 'x-mock-requester': requester });
}

async function submitted(page: Page, requester: string, scenario: string, key: string): Promise<void> {
  await headers(page, requester, scenario);
  await page.goto('/');
  await page.getByLabel('Drive 파일 ID').fill('synthetic-drive-resume-01');
  await page.getByLabel('요청 키').fill(key);
  await page.getByRole('button', { name: '심사 시작' }).click();
  await expect(page).toHaveURL(/thread=/);
}

async function advance(page: Page, text: string): Promise<void> {
  await page.clock.runFor(POLL);
  await expect(verdict(page)).toContainText(text);
}

const CASES: Case[] = [
  {
    state: 'form',
    primary: 1,
    async reach(page, r) {
      await headers(page, r);
      await page.goto('/');
      await page.getByLabel('요청 키').fill('demo-01');
    },
  },
  {
    state: 'conflict-409',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'published', 'demo-01');
      await page.getByRole('button', { name: '새 심사', exact: true }).click();
      await page.getByLabel('Drive 파일 ID').fill('synthetic-drive-resume-01');
      await page.getByLabel('요청 키').fill('demo-01');
      await page.getByRole('button', { name: '심사 시작' }).click();
      await expect(page.getByLabel('요청 키')).toHaveAttribute('aria-invalid', 'true');
    },
  },
  {
    state: 'queued',
    primary: 0,
    async reach(page, r) {
      await submitted(page, r, 'published', 'k-queued');
      await expect(verdict(page)).toContainText('심사 차례를 기다리는');
    },
  },
  {
    state: 'processing',
    primary: 0,
    async reach(page, r) {
      await submitted(page, r, 'published', 'k-processing');
      await advance(page, '라운드 1');
    },
  },
  {
    state: 'held',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'held', 'k-held');
      await advance(page, '라운드 1');
      await advance(page, '관리자 결정');
    },
  },
  {
    state: 'admin-approved-published',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'held', 'k-approved');
      await advance(page, '라운드 1');
      await advance(page, '관리자 결정');
      const thread = new URL(page.url()).searchParams.get('thread') ?? '';
      const res = await page.request.post(`/__mock/threads/${encodeURIComponent(thread)}/approve`, { headers: { 'x-mock-requester': r } });
      expect(res.ok()).toBe(true);
      await advance(page, '관리자 승인으로');
    },
  },
  {
    state: 'publication-pending',
    primary: 0,
    async reach(page, r) {
      await submitted(page, r, 'publication-pending', 'k-pending');
      await advance(page, '라운드 1');
      await advance(page, '발행을 확인하는 중');
    },
  },
  {
    state: 'published',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'published', 'k-published');
      await advance(page, '라운드 1');
      await advance(page, '발행됐습니다');
    },
  },
  {
    state: 'publication-failed',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'publication-failed', 'k-pubfail');
      await advance(page, '라운드 1');
      await advance(page, '발행하지 못했습니다');
    },
  },
  {
    state: 'failed',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'failed', 'k-failed');
      await advance(page, '실패');
    },
  },
  {
    state: 'forbidden-403',
    primary: 1,
    async reach(page, r) {
      await submitted(page, r, 'published', 'k-owner');
      await headers(page, `${r}-other`);
      await page.reload();
      await expect(verdict(page)).toContainText('권한이 없습니다');
    },
  },
  {
    state: 'network-retry',
    primary: 1,
    async reach(page, r) {
      await page.route('**/v1/candidate/*/dossier', (route) => route.abort('connectionrefused'));
      await submitted(page, r, 'published', 'k-network');
      await expect(page.getByText(/서버 응답을 받지 못했습니다/)).toBeVisible();
    },
  },
];

mkdirSync(OUT, { recursive: true });

for (const vp of VIEWPORTS) {
  for (const c of CASES) {
    test(`measure ${vp.name} ${c.state}`, async ({ page }, info) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.clock.install({ time: new Date('2026-12-09T15:00:00+09:00') });
      await c.reach(page, `measure-${vp.name}-${c.state}-${info.retry}`);
      // 개발 서버 도구 막대는 앱 화면이 아니므로 숨긴다.
      await page.addStyleTag({ content: 'astro-dev-toolbar{display:none!important}' });
      const m = await page.evaluate(measureScreen);
      writeFileSync(resolve(OUT, `${vp.name}-${c.state}.json`), JSON.stringify({ viewport: vp, state: c.state, ...m }, null, 2));
      await page.screenshot({ path: resolve(OUT, `${vp.name}-${c.state}.png`), fullPage: true, animations: 'disabled' });

      expect(m.overflowX, 'no sideways scroll').toBe(false);
      expect(m.contrastFails, 'text contrast 4.5:1').toEqual([]);
      expect(m.under44, 'touch targets 44px').toEqual([]);
      expect(m.statusChipsWithoutText, 'status not by colour alone').toBe(0);
      expect(m.filledButtons, `filled buttons: ${m.filledLabels.join(', ')}`).toBe(c.primary);
      if (c.primary === 1) expect(m.primaryBottom ?? Infinity, 'primary action in first screen').toBeLessThanOrEqual(vp.height);
      if (m.groupBetweenMinPx !== null && m.groupInsideMaxPx > 0) {
        expect(m.groupBetweenMinPx / m.groupInsideMaxPx, `between ${m.groupBetweenMinPx} / inside ${m.groupInsideMaxPx}`).toBeGreaterThanOrEqual(2);
      }
    });
  }
}
