// External-trial browser regression: real browser -> same-origin proxy -> real Fastify entry (HR_EXTERNAL_TRIAL=1)
// -> worker -> LangGraph -> PostgreSQL, with loopback provider stand-ins. No real service is called.
// Run: cd backend && npm run build && cd ../frontend && npm run e2e:trial
// Order matters: the provider fixture drops the first Notion create response it sees (the consensus card here),
// and the hold test asks the outer proxy to drop the first final-card create response. Run the file as a whole.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { startTrialStack } from './stack.mjs';

const OUT = process.env.TRIAL_E2E_OUT ?? fileURLToPath(new URL('../test-results/trial/', import.meta.url));
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe.configure({ mode: 'serial' });

/** @type {Awaited<ReturnType<typeof startTrialStack>>} */
let stack;
const notes = {};

test.beforeAll(async () => {
  test.setTimeout(180_000);
  mkdirSync(OUT, { recursive: true });
  stack = await startTrialStack({ pollMs: 300 });
});

test.afterAll(async () => {
  if (!stack) return;
  try {
    const scrub = text => stack.secrets.reduce((value, secret) => value.split(secret).join('<redacted>'), text);
    writeFileSync(join(OUT, 'exchanges.json'), scrub(JSON.stringify(stack.exchanges, null, 2)));
    writeFileSync(join(OUT, 'notion-creates.json'), JSON.stringify(stack.notionCreates, null, 2));
    writeFileSync(join(OUT, 'notes.json'), scrub(JSON.stringify(notes, null, 2)));
    writeFileSync(join(OUT, 'fastify.log'), scrub(stack.logs()));
  } finally {
    const failures = await stack.stop();
    if (failures.length) console.warn('trial stack cleanup:', failures);
  }
});

async function openPage(browser, viewport) {
  const context = await browser.newContext({ viewport });
  // The browser may reach only the loopback site; anything else (fonts, analytics, card links) is aborted.
  await context.route('**/*', route => (/^https?:\/\/127\.0\.0\.1(?::\d+)?\//.test(route.request().url()) ? route.continue() : route.abort()));
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', error => consoleErrors.push(String(error)));
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations += 1; });
  return { context, page, consoleErrors, navigations: () => navigations };
}

async function submit(page, role = 'backend') {
  await page.goto(stack.webOrigin);
  await page.getByLabel('Drive 파일 ID').fill(stack.fileId);
  await page.getByLabel('직무').fill(role);
  const accepted = page.waitForResponse(r => r.url().endsWith('/v1/candidate/screen') && r.request().method() === 'POST');
  await page.getByRole('button', { name: '심사 시작' }).click();
  const response = await accepted;
  expect(response.status()).toBe(202);
  const { thread_id: threadId } = await response.json();
  await expect(page).toHaveURL(new RegExp(`thread=${threadId}`));
  return threadId;
}

const verdict = page => page.locator('[data-verdict] h2');
const overflow = page => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
async function expectNoTokens(page) {
  const html = await page.content();
  for (const token of stack.browserMustNotSee) expect(html.includes(token), 'server token in page').toBe(false);
}

test('unlisted Drive file: the server refuses intake and the form shows the refusal without creating a job (phone)', async ({ browser }) => {
  const { context, page } = await openPage(browser, PHONE);
  await page.goto(stack.webOrigin);
  await page.getByLabel('Drive 파일 ID').fill('unlisted-file');
  const refused = page.waitForResponse(r => r.url().endsWith('/v1/candidate/screen'));
  await page.getByRole('button', { name: '심사 시작' }).click();
  expect((await refused).status()).toBe(403);
  const alert = page.getByRole('alert');
  await expect(alert).toBeVisible();
  notes.unlisted = { alert: await alert.innerText() };
  await expect(page).not.toHaveURL(/thread=/);
  expect(await overflow(page)).toBe(false);
  await page.screenshot({ path: join(OUT, '0-unlisted-refused-390.png'), fullPage: true });
  await context.close();
});

test('consensus: pending publication turns into the published card link without a reload (phone)', async ({ browser }) => {
  const { context, page, consoleErrors, navigations } = await openPage(browser, PHONE);
  const before = stack.provider.createCalls;
  const threadId = await submit(page);
  const navigationsAfterSubmit = navigations();

  // The page itself shows the pending publication sentence first, then swaps in the link.
  await expect(verdict(page)).toContainText('Notion 발행을 확인하는 중입니다', { timeout: 30_000 });
  const link = page.getByRole('link', { name: /Notion 결과 열기/ });
  await expect(link).toHaveCount(0);
  await page.screenshot({ path: join(OUT, '1a-consensus-pending-390.png'), fullPage: true });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const seen = stack.dossiersFor(threadId);
  const final = seen.at(-1);
  expect(final.status).toBe('completed');
  expect(final.publication.status).toBe('published');
  await expect(link).toHaveAttribute('href', final.publication.url);
  expect(final.publication.url).toBe(stack.provider.cards.get(final.publication.key)?.url);
  // The browser itself observed the pending state before the link, on the same document.
  const pendingIndex = seen.findIndex(d => d.status === 'completed' && d.publication.status === 'pending_confirmation');
  expect(pendingIndex, 'browser polled a pending_confirmation dossier').toBeGreaterThanOrEqual(0);
  expect(navigations()).toBe(navigationsAfterSubmit);
  await expect(verdict(page)).toContainText('Notion에 발행됐습니다');

  // Questions and evidence from the PDF.
  expect(final.interviewQuestions.map(q => q.evidenceIds)).toEqual([['pdf-1-1'], ['pdf-1-2'], ['pdf-1-3']]);
  expect(final.resumeFacts[0].source.page).toBe(1);
  await expect(page.getByText('면접 질문 3개')).toBeVisible();

  // One Notion create for this case even though the first create response was lost.
  expect(stack.provider.createCalls - before).toBe(1);
  expect(await overflow(page)).toBe(false);
  expect(consoleErrors).toEqual([]);
  await expectNoTokens(page);
  await page.screenshot({ path: join(OUT, '1-consensus-published-390.png'), fullPage: true });
  notes.consensus = { threadId, polledStatuses: seen.map(d => `${d.status}/${d.publication.status}`), createCalls: stack.provider.createCalls - before };
  await context.close();
});

test('restart: a killed server is replaced and the open page reaches the published link (phone)', async ({ browser }) => {
  const { context, page, consoleErrors, navigations } = await openPage(browser, PHONE);
  const before = stack.provider.createCalls;
  const oldPid = stack.serverPid();
  const savedBefore = stack.savedBy(oldPid);
  const threadId = await submit(page);
  const navigationsAfterSubmit = navigations();
  const killed = await stack.stopServer('SIGKILL');
  expect(killed?.signal).toBe('SIGKILL');
  // The killed server never saved this job's result, so the new server had to finish it.
  expect(stack.savedBy(oldPid), 'job still in flight when the server was killed').toBe(savedBefore);
  await page.waitForTimeout(1500);
  await stack.startServer();
  const link = page.getByRole('link', { name: /Notion 결과 열기/ });
  await expect(link).toBeVisible({ timeout: 45_000 });
  const final = stack.dossiersFor(threadId).at(-1);
  expect(final.publication.status).toBe('published');
  await expect(link).toHaveAttribute('href', final.publication.url);
  expect(navigations()).toBe(navigationsAfterSubmit);
  expect(await overflow(page)).toBe(false);
  expect(stack.savedBy(stack.serverPid()), 'new server saved the result').toBeGreaterThanOrEqual(1);
  expect(stack.provider.createCalls - before, 'one card for the restarted case').toBe(1);
  // While the server was down the proxy answered 500; those failed loads are the only allowed console errors.
  // Each allowed 500 must match a request the proxy could not deliver, so a real Fastify 500 still fails here.
  const downs = consoleErrors.filter(text => /status of 500/.test(text));
  expect(consoleErrors.filter(text => !downs.includes(text))).toEqual([]);
  expect(downs.length).toBe(stack.exchanges.filter(e => e.upstreamDown).length);
  await expectNoTokens(page);
  await page.screenshot({ path: join(OUT, '2-restart-published-390.png'), fullPage: true });
  notes.restart = { threadId, killed, consoleErrors: consoleErrors.length };
  await context.close();
});

test('hold: only an approval card, intake token is refused, admin approval publishes one final card (desktop)', async ({ browser }) => {
  const { context, page, consoleErrors, navigations } = await openPage(browser, DESKTOP);
  stack.provider.requestHold();
  const before = stack.provider.createCalls;
  const threadId = await submit(page);
  const navigationsAfterSubmit = navigations();

  await expect(verdict(page)).toContainText('관리자', { timeout: 30_000 });
  const approvalLink = page.locator('[data-step="3"] a[href^="https://"]');
  await expect(approvalLink).toHaveCount(1, { timeout: 15_000 });
  const held = stack.dossiersFor(threadId).at(-1);
  expect(held.status).toBe('needs_review');
  expect(held.adminReview.card.status).toBe('published');
  await expect(approvalLink).toHaveAttribute('href', held.adminReview.card.url);
  expect(held.publication.status).toBe('not_requested');
  expect(stack.provider.createCalls - before, 'approval card only, no automatic final card').toBe(1);
  expect(await overflow(page)).toBe(false);
  await page.screenshot({ path: join(OUT, '3-held-approval-card-1440.png'), fullPage: true });

  const approval = {
    action: 'approve', requestKey: held.adminReview.requestKey, eventId: `trial-e2e-${threadId}`,
    finalDecision: {
      code: 'advance_to_interview', version: 'final-trial-v1',
      reason: 'Verified the synthetic evidence', evidenceIds: ['pdf-1-1'],
    },
  };
  // The proxy never forwards approvals from the browser side.
  const fromBrowser = await page.evaluate(async path => (await fetch(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  })).status, `/v1/candidate/${threadId}/admin-approval`);
  expect(fromBrowser).toBe(404);
  const intake = await stack.approve(threadId, approval, 'intake');
  expect(intake.status).toBe(403);

  stack.dropNextNotionCreate();
  const first = await stack.approve(threadId, approval);
  const retry = await stack.approve(threadId, approval);
  expect(first.status).toBe(200);
  expect(retry.status).toBe(200);
  // The first final-card create response really was lost, and the retry did not create a second card.
  expect(stack.notionCreates.filter(c => c.dropped)).toHaveLength(1);
  expect(first.body.publication?.status).toBe('pending_confirmation');

  const finalLink = page.getByRole('link', { name: /Notion 결과 열기/ });
  await expect(finalLink).toBeVisible({ timeout: 30_000 });
  const final = stack.dossiersFor(threadId).at(-1);
  expect(final.status).toBe('completed');
  expect(final.publication.status).toBe('published');
  expect(final.publication.pageId).not.toBe(held.adminReview.card.pageId);
  await expect(finalLink).toHaveAttribute('href', final.publication.url);
  expect(stack.provider.createCalls - before, 'one approval card + one final card').toBe(2);
  const again = await stack.approve(threadId, approval);
  expect(again.status).toBe(200);
  await page.waitForTimeout(1500);
  expect(stack.provider.createCalls - before).toBe(2);
  expect(navigations()).toBe(navigationsAfterSubmit);
  expect(await overflow(page)).toBe(false);
  // The refused browser approval is the only console error.
  expect(consoleErrors).toHaveLength(1);
  expect(consoleErrors[0]).toMatch(/status of 404/);
  await expectNoTokens(page);
  const raw = JSON.stringify(stack.exchanges);
  for (const token of stack.browserMustNotSee) expect(raw.includes(token), 'server token in proxied traffic').toBe(false);
  await page.screenshot({ path: join(OUT, '4-approved-published-1440.png'), fullPage: true });
  notes.hold = {
    threadId, first: { status: first.status, publication: first.body.publication?.status },
    retry: { status: retry.status, publication: retry.body.publication?.status },
    polledStatuses: stack.dossiersFor(threadId).map(d => `${d.status}/${d.adminReview?.card?.status ?? '-'}/${d.publication.status}`),
    createCalls: stack.provider.createCalls - before,
  };
  await context.close();
});
