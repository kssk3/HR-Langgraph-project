// F6 E2E: 화면 흐름을 F4 모의 서버로 끝까지 따라간다. 글자와 역할로 찾고 networkidle은 쓰지 않는다.
// 모의 서버 머리글: x-mock-requester(요청자), x-mock-scenario(진행 시나리오). 테스트마다 요청자를 달리한다.
import { expect, test, type Page } from '@playwright/test';

const FILE = 'synthetic-drive-resume-01';
let seq = 0;

function requesterFor(title: string): string {
  seq += 1;
  return `e2e-${seq}-${title.replace(/[^a-z0-9]+/gi, '-').slice(0, 24)}`;
}

async function as(page: Page, requester: string, scenario?: string): Promise<void> {
  await page.setExtraHTTPHeaders(scenario ? { 'x-mock-requester': requester, 'x-mock-scenario': scenario } : { 'x-mock-requester': requester });
}

async function submit(page: Page, key: string, file = FILE): Promise<void> {
  await page.getByLabel('Drive 파일 ID').fill(file);
  await page.getByLabel('요청 키').fill(key);
  await page.getByRole('button', { name: '심사 시작' }).click();
}

const verdict = (page: Page) => page.locator('[data-verdict] h2');
const primaries = (page: Page) => page.locator('.btn-primary');

function threadOf(page: Page): string {
  const id = new URL(page.url()).searchParams.get('thread');
  if (!id) throw new Error(`no thread in ${page.url()}`);
  return id;
}

test('submit → queued → processing → published, with folded done steps and one result link', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'published');
  await page.goto('/');
  await expect(primaries(page)).toHaveCount(1);
  await expect(page.getByLabel('직무')).toHaveValue('backend_developer');
  await expect(page.getByLabel('요청 키')).toHaveValue(/^req-\d{8}-[0-9a-f]{8}$/);
  await submit(page, 'e2e-published');

  await expect(page).toHaveURL(/\?thread=thread-mock-\d+/);
  await expect(verdict(page)).toContainText('Notion에 발행됐습니다');
  await expect(verdict(page)).toContainText('직급 검토 조건으로 면접 진행');

  const result = page.getByRole('link', { name: /Notion 결과 열기/ });
  await expect(result).toHaveAttribute('href', /^https:\/\/notion\.example\//);
  await expect(result).toHaveAttribute('target', '_blank');
  await expect(result).toHaveAttribute('rel', /noopener/);
  await expect(primaries(page)).toHaveCount(1);

  // 끝난 단계 ②③은 한 줄로 접혀 있고, 펼치면 라운드와 합의 내용이 보인다.
  const step2 = page.locator('[data-step="2"] details.fold');
  await expect(step2).not.toHaveAttribute('open', '');
  await expect(step2.locator('summary')).toContainText('재심의 1회 · 합의함');
  await step2.locator('summary').click();
  await expect(step2.getByText('라운드 2')).toBeVisible();
  await expect(step2.getByText('해결됨')).toBeVisible();
  await expect(page.locator('[data-step="3"] summary')).toContainText('합의 · 직급 검토 조건으로 면접 진행');
  await expect(page.getByText('근거 5건')).toBeVisible();
  await expect(page.getByText('면접 질문 3개')).toBeVisible();

  // 새로고침해도 같은 건을 이어서 보고, 요청 요약이 남는다.
  await page.reload();
  await expect(verdict(page)).toContainText('Notion에 발행됐습니다');
  await expect(page.getByLabel('요청한 심사')).toContainText(FILE);
});

test('held: approval card link, then admin approval via the mock moves to published', async ({ page }, info) => {
  const requester = requesterFor(info.title);
  await as(page, requester, 'held');
  await page.goto('/');
  await submit(page, 'e2e-held');
  await expect(verdict(page)).toContainText('관리자 결정');
  const card = page.getByRole('link', { name: /Notion 승인 카드 열기/ });
  await expect(card).toHaveAttribute('href', /^https:\/\/notion\.example\/synthetic-approval-card-01$/);
  await expect(primaries(page)).toHaveCount(1);
  await expect(page.locator('[data-step="2"] summary')).toContainText('재심의 2회 · 합의 못함');
  await page.getByText('관리자가 정할 것 2가지').click();
  await expect(page.getByText(/직급 협의를 진행할 수 있는지/)).toBeVisible();

  const approved = await page.request.post(`/__mock/threads/${encodeURIComponent(threadOf(page))}/approve`, { headers: { 'x-mock-requester': requester } });
  expect(approved.ok()).toBe(true);
  await expect(verdict(page)).toContainText('관리자 승인으로 결론은');
  await expect(page.locator('[data-step="3"] summary')).toContainText('관리자 승인');
  await expect(page.getByRole('link', { name: /Notion 결과 열기/ })).toBeVisible();
});

test('publication pending: waits with no filled button and keeps checking', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'publication-pending');
  await page.goto('/');
  await submit(page, 'e2e-pending');
  await expect(verdict(page)).toContainText('Notion 발행을 확인하는 중');
  await expect(primaries(page)).toHaveCount(0);
  await expect(page.locator('[data-step="4"]')).toContainText('같은 발행 키로 한 번만 만듭니다');
  // 자동 조회가 계속 돈다: 서버로 조회 요청이 더 간다.
  await page.waitForRequest((r) => r.url().includes('/dossier'));
});

test('publication failed: keeps the conclusion and re-checks on request', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'publication-failed');
  await page.goto('/');
  await submit(page, 'e2e-pubfail');
  await expect(verdict(page)).toContainText('Notion에 발행하지 못했습니다');
  const recheck = page.getByRole('button', { name: '발행 상태 다시 확인' });
  await expect(recheck).toHaveClass(/btn-primary/);
  const request = page.waitForRequest((r) => r.url().includes('/dossier'));
  await recheck.click();
  await request;
  await expect(verdict(page)).toContainText('Notion에 발행하지 못했습니다');
});

test('failed: shows the error and starts a new screening with a new key', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'failed');
  await page.goto('/');
  await submit(page, 'e2e-failed');
  await expect(verdict(page)).toContainText('심사가 중간에 실패');
  await expect(page.locator('[data-step="2"]')).toContainText('graph_execution_failed');
  const restart = page.getByRole('button', { name: '새 심사 시작' });
  await expect(restart).toHaveClass(/btn-primary/);
  await expect(page.getByRole('button', { name: '새 심사', exact: true })).toHaveCount(0);
  await restart.click();
  await expect(page).not.toHaveURL(/thread=/);
  await expect(page.getByLabel('Drive 파일 ID')).toBeFocused();
  await expect(page.getByLabel('요청 키')).not.toHaveValue('e2e-failed');
  // 안내 문구대로 파일과 직무는 이어받는다(검토 지적 2).
  await expect(page.getByLabel('Drive 파일 ID')).toHaveValue(FILE);
  await expect(page.getByLabel('직무')).toHaveValue('backend_developer');
});

test('polling with no change keeps the same nodes, focus and one announcement (review finding 1)', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'held');
  await page.goto('/');
  await submit(page, 'e2e-steady');
  await expect(verdict(page)).toContainText('관리자');
  await expect(verdict(page)).toBeFocused();
  // 표시를 붙여 두고 조회가 몇 번 지난 뒤에도 같은 요소인지 본다(다시 그리면 표시가 사라진다).
  await page.locator('#verdict-title').evaluate((el) => el.setAttribute('data-mark', '1'));
  const before = await page.locator('[data-checked]').textContent();
  for (let i = 0; i < 3; i++) await page.waitForRequest((r) => r.url().includes('/dossier'));
  await expect(page.locator('[data-checked]')).not.toHaveText(before ?? '', { timeout: 5000 });
  await expect(page.locator('#verdict-title[data-mark="1"]')).toHaveCount(1);
  await expect(verdict(page)).toBeFocused();
  const status = page.getByRole('status');
  await expect(status).toHaveCount(1);
  await expect(status).toContainText('관리자');
  await expect(page.locator('[aria-live]')).toHaveCount(0);
});

test('409: reusing a key marks the key field; a new key is accepted', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'published');
  await page.goto('/');
  await submit(page, 'e2e-dup');
  await expect(page).toHaveURL(/thread=/);
  await page.getByRole('button', { name: '새 심사', exact: true }).click();
  await submit(page, 'e2e-dup');
  const key = page.getByLabel('요청 키');
  await expect(key).toHaveAttribute('aria-invalid', 'true');
  await expect(key).toBeFocused();
  await expect(page.getByText('이미 사용한 요청 키입니다. 새 키를 넣으면 새 심사로 접수됩니다.')).toBeVisible();
  await expect(page.getByLabel('Drive 파일 ID')).toHaveValue(FILE);
  await key.fill('e2e-dup-2');
  await page.getByRole('button', { name: '심사 시작' }).click();
  await expect(page).toHaveURL(/thread=/);
});

test('400 and 503 on submit show the reason and keep the input', async ({ page }, info) => {
  const requester = requesterFor(info.title);
  await as(page, requester);
  await page.goto('/');
  await page.getByLabel('Drive 파일 ID').fill('   ');
  await page.getByRole('button', { name: '심사 시작' }).click();
  await expect(page.getByRole('alert')).toContainText('A Drive file ID is required.');

  await as(page, requester, 'intake-unavailable');
  await submit(page, 'e2e-503');
  await expect(page.getByRole('alert')).toContainText('The job was not confirmed as stored.');
  await expect(page.getByRole('alert')).toContainText('잠시 뒤 다시 보내 주세요');
  await expect(page.getByLabel('요청 키')).toHaveValue('e2e-503');
});

test('403: another requester cannot see the result; fixed Korean message', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'published');
  await page.goto('/');
  await submit(page, 'e2e-owner');
  await expect(page).toHaveURL(/thread=/);
  await as(page, requesterFor(`${info.title}-other`));
  await page.reload();
  await expect(verdict(page)).toHaveText('이 심사 결과를 조회할 권한이 없습니다.');
  await expect(page.getByText('요청한 사람만 결과를 볼 수 있습니다.')).toBeVisible();
  await expect(page.getByRole('button', { name: '새 심사 시작' })).toHaveClass(/btn-primary/);
  await expect(page.locator('[data-steps]')).toHaveCount(0);
});

test('404: unknown thread says it was not found', async ({ page }, info) => {
  await as(page, requesterFor(info.title));
  await page.goto('/?thread=thread-does-not-exist');
  await expect(verdict(page)).toContainText('찾지 못했습니다');
  await expect(primaries(page)).toHaveCount(1);
});

test('network errors: warning with "check now", then recovers', async ({ page }, info) => {
  await as(page, requesterFor(info.title), 'published');
  let block = true;
  await page.route('**/v1/candidate/*/dossier', (route) => (block ? route.abort('connectionrefused') : route.fallback()));
  await page.goto('/');
  await submit(page, 'e2e-network');
  await expect(page.getByText(/서버 응답을 받지 못했습니다/)).toBeVisible();
  const now = page.getByRole('button', { name: '지금 다시 확인' });
  await expect(now).toHaveClass(/btn-primary/);
  block = false;
  await now.click();
  await expect(verdict(page)).toContainText('Notion에 발행됐습니다');
  await expect(page.getByText(/서버 응답을 받지 못했습니다/)).toHaveCount(0);
});

test('unknown dossier status is shown as received', async ({ page }, info) => {
  const requester = requesterFor(info.title);
  await as(page, requester, 'published');
  await page.route('**/v1/candidate/*/dossier', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, status: 'archived' } });
  });
  await page.goto('/');
  await submit(page, 'e2e-unknown');
  await expect(verdict(page)).toContainText('"archived"');
});
