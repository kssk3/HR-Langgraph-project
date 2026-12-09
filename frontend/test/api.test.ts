// F3 API 호출부 단위 테스트. 공통 계약 예시(docs/contracts/http.v1.json)를 그대로 응답으로 돌려준다.
// 예시 위치: 환경 변수 CONTRACTS_DIR, 없으면 저장소 루트의 docs/contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApiClient, DEFAULT_ERROR_MESSAGES, type ApiErrorKind, type ScreenRequest } from '../src/lib/api.ts';

const contractsDir = process.env['CONTRACTS_DIR'] ?? resolve(import.meta.dirname, '../../docs/contracts');
const http = JSON.parse(readFileSync(resolve(contractsDir, 'http.v1.json'), 'utf8'));

const BASE = 'http://api.test';
const THREAD = http.post.examples.accept.response.body.thread_id as string;

interface Captured {
  url: string;
  method: string;
  body: string | null;
}

function fakeFetch(httpStatus: number, body: unknown, captured: Captured[] = []): typeof fetch {
  return async (input, init) => {
    captured.push({
      url: String(input),
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? init.body : null,
    });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status: httpStatus,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('fixture release is the one these tests were written for', () => {
  assert.equal(http.fixtureVersion, '1.0.0');
  assert.equal(http.decisionRevision, 195);
  assert.equal(http.synthetic, true);
});

// --- POST: 제출 ---
const postExpectations: Record<string, { ok: true } | { ok: false; kind: ApiErrorKind }> = {
  accept: { ok: true },
  // 결정 195: 같은 요청자가 쓴 키를 다시 쓰면 내용이 같아도 달라도 409.
  replay: { ok: false, kind: 'conflict' },
  'key-conflict': { ok: false, kind: 'conflict' },
  'same-file-role-new-key': { ok: true },
  'same-key-different-requester': { ok: true },
  'invalid-request': { ok: false, kind: 'invalid_request' },
  'intake-unavailable': { ok: false, kind: 'server' },
};

test('every POST example has an expectation', () => {
  assert.deepEqual(Object.keys(http.post.examples).sort(), Object.keys(postExpectations).sort());
});

for (const [name, example] of Object.entries<any>(http.post.examples)) {
  test(`POST ${name}`, async () => {
    const captured: Captured[] = [];
    const client = createApiClient({ baseUrl: `${BASE}/`, fetch: fakeFetch(example.response.httpStatus, example.response.body, captured) });
    const result = await client.submitScreening(example.request as ScreenRequest);

    assert.equal(captured.length, 1);
    assert.equal(captured[0]?.url, `${BASE}${http.post.path}`);
    assert.equal(captured[0]?.method, 'POST');
    assert.deepEqual(JSON.parse(captured[0]?.body ?? 'null'), example.request);

    const expected = postExpectations[name];
    if (expected?.ok) {
      assert.deepEqual(result, { ok: true, data: example.response.body });
    } else {
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.error.kind, expected?.kind);
      assert.equal(result.error.httpStatus, example.response.httpStatus);
      assert.equal(result.error.code, example.response.body.error.code);
      assert.equal(result.error.message, example.response.body.error.message);
    }
  });
}

test('POST duplicate key: 409 with Korean message and no thread_id, for same and changed payload', async () => {
  for (const name of ['replay', 'key-conflict']) {
    const example = http.post.examples[name];
    assert.equal(example.requesterId, http.post.examples.accept.requesterId);
    assert.equal(example.request.idempotency_key, http.post.examples.accept.request.idempotency_key);
    const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(409, example.response.body) }).submitScreening(example.request);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.kind, 'conflict');
    assert.equal(result.error.message, '이미 사용한 요청 키입니다.');
    // 거절 응답 본문에는 오류만 있고 thread_id가 없다.
    assert.deepEqual(Object.keys(example.response.body), ['error']);
  }
  assert.deepEqual(http.post.examples.replay.request, http.post.examples.accept.request);
  assert.notDeepEqual(http.post.examples['key-conflict'].request, http.post.examples.accept.request);
});

test('POST new key or other requester gets a new thread, not the first one', async () => {
  const threads = new Set([THREAD]);
  for (const name of ['same-file-role-new-key', 'same-key-different-requester']) {
    const example = http.post.examples[name];
    const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(202, example.response.body) }).submitScreening(example.request);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(threads.has(result.data.thread_id), false, name);
    threads.add(result.data.thread_id);
  }
});

test('requesterId is test context, never sent in the request body', async () => {
  const captured: Captured[] = [];
  const example = http.post.examples['same-key-different-requester'];
  await createApiClient({ baseUrl: BASE, fetch: fakeFetch(202, example.response.body, captured) }).submitScreening(example.request);
  assert.equal('requesterId' in JSON.parse(captured[0]?.body ?? '{}'), false);
});

test('409 or 403 without a server message falls back to Korean guidance', async () => {
  const conflict = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(409, {}) }).submitScreening(http.post.examples.accept.request);
  const forbidden = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(403, '') }).getDossier(THREAD);
  assert.equal(conflict.ok || conflict.error.message, DEFAULT_ERROR_MESSAGES.conflict);
  assert.equal(forbidden.ok || forbidden.error.message, DEFAULT_ERROR_MESSAGES.forbidden);
});

test('GET 403 always shows the fixed Korean guidance, even if the server sends other text', async () => {
  const body = { error: { code: 'dossier_forbidden', message: 'Forbidden' } };
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(403, body) }).getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.message, DEFAULT_ERROR_MESSAGES.forbidden);
  assert.equal(result.error.code, 'dossier_forbidden');
});

test('POST 403 does not reuse the dossier-viewing message', async () => {
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(403, {}) }).submitScreening(http.post.examples.accept.request);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'forbidden');
  assert.notEqual(result.error.message, DEFAULT_ERROR_MESSAGES.forbidden);
});

test('401 is unauthorized, not forbidden', async () => {
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(401, {}) }).getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'unauthorized');
  assert.equal(result.error.message, DEFAULT_ERROR_MESSAGES.unauthorized);
});

test('other 4xx (413, 429) are request rejections, not response format errors', async () => {
  for (const status of [413, 429]) {
    const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(status, {}) }).submitScreening(http.post.examples.accept.request);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.kind, 'invalid_request', String(status));
    assert.match(result.error.message, /요청을 처리하지 못했습니다/);
  }
});

// --- GET: 조회 ---
const getErrors: Record<string, ApiErrorKind> = { forbidden: 'forbidden', 'not-found': 'not_found' };

for (const [name, example] of Object.entries<any>(http.get.examples)) {
  test(`GET ${name}`, async () => {
    const captured: Captured[] = [];
    const client = createApiClient({ baseUrl: BASE, fetch: fakeFetch(example.httpStatus, example.body, captured) });
    const result = await client.getDossier(THREAD);

    assert.equal(captured[0]?.url, `${BASE}${http.get.pathTemplate.replace('{thread_id}', THREAD)}`);
    assert.equal(captured[0]?.method, 'GET');

    if (example.httpStatus === 200) {
      assert.equal(result.ok, true, result.ok ? '' : result.error.message);
      if (!result.ok) return;
      // 검사를 통과한 값은 예시와 한 글자도 다르지 않아야 한다(채워 넣거나 버린 값 없음).
      assert.deepEqual(result.data, example.body);
    } else {
      assert.equal(result.ok, false);
      if (result.ok) return;
      assert.equal(result.error.kind, getErrors[name]);
      assert.equal(result.error.code, example.body.error.code);
    }
  });
}

test('GET examples cover every dossier and publication state in the plan', () => {
  const bodies = Object.values<any>(http.get.examples).filter((e) => e.httpStatus === 200).map((e) => e.body);
  assert.deepEqual(new Set(bodies.map((b) => b.status)), new Set(['queued', 'processing', 'needs_review', 'failed', 'completed']));
  assert.deepEqual(
    new Set(bodies.map((b) => b.publication.status)),
    new Set(['not_requested', 'pending_confirmation', 'published', 'failed']),
  );
});

test('GET 403 keeps the exact Korean guidance and 404 stays not_found', async () => {
  const forbidden = http.get.examples.forbidden;
  assert.equal(forbidden.httpStatus, 403);
  assert.deepEqual(Object.keys(forbidden.body), ['error']);
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(403, forbidden.body) }).getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'forbidden');
  assert.equal(result.error.message, '이 심사 결과를 조회할 권한이 없습니다.');
  assert.equal(http.get.examples['not-found'].httpStatus, 404);
});

// --- 결정 195: 관리자 승인 대기 카드와 최종 발행 구분 ---
async function getExample(name: string, mutate?: (body: any) => void) {
  const body = structuredClone(http.get.examples[name].body);
  mutate?.(body);
  return createApiClient({ baseUrl: BASE, fetch: fakeFetch(200, body) }).getDossier(THREAD);
}

test('held: approval card is waiting, admin checks are present, no final decision or final card', async () => {
  const result = await getExample('held');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const d = result.data;
  assert.equal(d.status, 'needs_review');
  assert.equal(d.reconciliationAttempts, 2);
  assert.equal(d.adminReview?.status, 'pending_approval');
  assert.equal(d.adminReview?.approval, null);
  assert.ok((d.adminReview?.reason ?? '').length > 0);
  assert.ok((d.adminReview?.checks.length ?? 0) >= 1);
  for (const check of d.adminReview?.checks ?? []) {
    assert.ok(check.question.length > 0);
    assert.ok(check.evidenceIds.length > 0);
    // 관리자가 보는 근거는 dossier 안에 실제로 있어야 한다.
    for (const id of check.evidenceIds) assert.ok(d.resumeFacts.some((f) => f.id === id), id);
  }
  assert.equal(d.adminReview?.card.status, 'published');
  assert.notEqual(d.adminReview?.card.url, null);
  assert.equal(d.finalDecision, null);
  assert.equal(d.publication.status, 'not_requested');
  assert.equal(d.publication.url, null);
});

test('admin-approved-published: verified approval and a separate final card', async () => {
  const result = await getExample('admin-approved-published');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const d = result.data;
  assert.equal(d.adminReview?.status, 'approved');
  assert.ok(d.adminReview?.approval?.verifiedAdminId);
  assert.equal(d.publication.status, 'published');
  assert.notEqual(d.finalDecision, null);
  assert.notEqual(d.publication.key, d.adminReview?.requestKey);
  assert.notEqual(d.publication.url, d.adminReview?.card.url);
  // 관리자 승인은 심사위원 합의로 기록되지 않는다.
  assert.equal(d.isConsensus, false);
  assert.ok(d.conflictReasons.some((c) => !c.resolved));
});

test('dossiers without admin review have no adminReview key', async () => {
  const result = await getExample('published');
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal('adminReview' in result.data, false);
});

const adminMalformed: Record<string, [string, (b: any) => void]> = {
  'final card published while approval pending': ['held', (b) => {
    b.publication = { status: 'published', key: 'k-final', pageId: 'p', url: 'https://notion.example/final', error: null };
  }],
  'final decision while approval pending': ['held', (b) => {
    b.finalDecision = { code: 'x', version: 'v', evidenceIds: [] };
  }],
  'approval record while pending': ['held', (b) => {
    b.adminReview.approval = { eventId: 'e', verifiedAdminId: 'a' };
  }],
  'approved without verified admin': ['admin-approved-published', (b) => {
    b.adminReview.approval = null;
  }],
  'approved with empty admin id': ['admin-approved-published', (b) => {
    b.adminReview.approval.verifiedAdminId = '';
  }],
  'no admin checks': ['held', (b) => {
    b.adminReview.checks = [];
  }],
  'empty admin question': ['held', (b) => {
    b.adminReview.checks[0].question = '';
  }],
  'final card reuses approval card key': ['admin-approved-published', (b) => {
    b.publication.key = b.adminReview.requestKey;
  }],
  'final card reuses approval card URL': ['admin-approved-published', (b) => {
    b.publication.url = b.adminReview.card.url;
  }],
  'approval card published without URL': ['held', (b) => {
    b.adminReview.card.url = null;
  }],
  'final card reuses approval card Notion page': ['admin-approved-published', (b) => {
    b.publication.pageId = b.adminReview.card.pageId;
  }],
  'admin review without evidence': ['held', (b) => {
    b.adminReview.evidenceIds = [];
  }],
  'admin check without evidence': ['held', (b) => {
    b.adminReview.checks[0].evidenceIds = [];
  }],
  'admin check cites evidence not in resumeFacts': ['held', (b) => {
    b.adminReview.checks[0].evidenceIds = ['fact-does-not-exist'];
  }],
};

for (const [name, [base, mutate]] of Object.entries(adminMalformed)) {
  test(`GET rejects admin review response: ${name}`, async () => {
    const result = await getExample(base, mutate);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.error.kind, 'invalid_response', result.error.message);
  });
}

// F3-195-01: 재심의 2회 뒤 미합의 건은 관리자 승인 정보(adminReview) 없이 받을 수 없다.
const missingAdminReview: Record<string, [string, (b: any) => void]> = {
  'held without adminReview, final not requested': ['held', (b) => {
    delete b.adminReview;
  }],
  'held without adminReview, final published': ['held', (b) => {
    delete b.adminReview;
    b.publication = { status: 'published', key: 'k-final', pageId: 'p-final', url: 'https://notion.example/final', error: null };
  }],
  'approved-published without adminReview': ['admin-approved-published', (b) => {
    delete b.adminReview;
  }],
  'held without adminReview, consensus unknown, final published': ['held', (b) => {
    delete b.adminReview;
    b.isConsensus = null;
    b.publication = { status: 'published', key: 'k-final', pageId: 'p-final', url: 'https://notion.example/final', error: null };
  }],
  'held without adminReview after one round, final published': ['held', (b) => {
    delete b.adminReview;
    b.reconciliationAttempts = 1;
    b.publication = { status: 'published', key: 'k-final', pageId: 'p-final', url: 'https://notion.example/final', error: null };
  }],
};

for (const [name, [base, mutate]] of Object.entries(missingAdminReview)) {
  test(`GET rejects unresolved dossier after two rounds: ${name}`, async () => {
    const before = await getExample(base);
    assert.equal(before.ok, true, 'unchanged example must still be accepted');
    const result = await getExample(base, mutate);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.kind, 'invalid_response');
    assert.match(result.error.message, /dossier\.adminReview/);
  });
}

test('dossiers without the two-round disagreement do not need adminReview', async () => {
  for (const name of ['queued', 'processing', 'failed', 'publication-pending', 'published', 'publication-failed']) {
    const result = await getExample(name);
    assert.equal(result.ok, true, name);
    if (!result.ok) return;
    assert.equal('adminReview' in result.data, false, name);
  }
});

test('unknown admin review status is reported as unsupported', async () => {
  const result = await getExample('held', (b) => (b.adminReview.status = 'synthetic_future_review'));
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'unsupported_status');
  assert.equal(result.error.receivedStatus, 'synthetic_future_review');
});

// --- 모르는 상태: 아는 값으로 바꾸지 않는다 ---
test('GET unknown dossier status is reported as unsupported, not substituted', async () => {
  const negative = http.get.negativeClientExample.response;
  const client = createApiClient({ baseUrl: BASE, fetch: fakeFetch(negative.httpStatus, negative.body) });
  const result = await client.getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'unsupported_status');
  assert.equal(result.error.receivedStatus, negative.body.status);
});

test('GET unknown publication status is reported as unsupported', async () => {
  const body = structuredClone(http.get.examples.published.body);
  body.publication.status = 'synthetic_future_publication';
  const client = createApiClient({ baseUrl: BASE, fetch: fakeFetch(200, body) });
  const result = await client.getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'unsupported_status');
  assert.equal(result.error.receivedStatus, 'synthetic_future_publication');
});

// --- 응답 형식 오류 ---
async function getWith(mutate: (body: any) => void) {
  const body = structuredClone(http.get.examples.published.body);
  mutate(body);
  return createApiClient({ baseUrl: BASE, fetch: fakeFetch(200, body) }).getDossier(THREAD);
}

const malformed: Record<string, (body: any) => void> = {
  'missing publication': (b) => delete b.publication,
  'published without url': (b) => (b.publication.url = null),
  'pending confirmation with url': (b) => (b.publication.status = 'pending_confirmation'),
  'failed publication without error': (b) => {
    b.publication.status = 'failed';
    b.publication.url = null;
    b.publication.error = null;
  },
  'failed dossier without error': (b) => (b.status = 'failed'),
  'negative reconciliation count': (b) => (b.reconciliationAttempts = -1),
  'evidence id not a string': (b) => (b.finalDecision.evidenceIds = [1]),
  'published without publication key': (b) => (b.publication.key = null),
  'other thread returned': (b) => (b.thread_id = 'thread-other'),
};

for (const [name, mutate] of Object.entries(malformed)) {
  test(`GET rejects malformed response: ${name}`, async () => {
    const result = await getWith(mutate);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.error.kind, 'invalid_response');
  });
}

test('POST 202 without thread_id is an invalid response', async () => {
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(202, {}) }).submitScreening(http.post.examples.accept.request);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.kind, 'invalid_response');
});

test('non-JSON success body is an invalid response', async () => {
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(200, '<html>') }).getDossier(THREAD);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.kind, 'invalid_response');
});

test('error status with a non-JSON body still maps by HTTP status', async () => {
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(502, 'Bad Gateway') }).getDossier(THREAD);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'server');
  assert.equal(result.error.code, null);
});

// --- 네트워크·입력 ---
test('network failure is reported as network error', async () => {
  const failing: typeof fetch = async () => {
    throw new TypeError('fetch failed');
  };
  const result = await createApiClient({ baseUrl: BASE, fetch: failing }).submitScreening(http.post.examples.accept.request);
  assert.deepEqual(result, { ok: false, error: { kind: 'network', httpStatus: null, code: null, message: 'fetch failed' } });
});

test('empty thread id is rejected without a request', async () => {
  const captured: Captured[] = [];
  const result = await createApiClient({ baseUrl: BASE, fetch: fakeFetch(200, {}, captured) }).getDossier('');
  assert.equal(captured.length, 0);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.kind, 'invalid_request');
});

test('thread id is encoded in the path', async () => {
  const captured: Captured[] = [];
  await createApiClient({ baseUrl: BASE, fetch: fakeFetch(404, http.get.examples['not-found'].body, captured) }).getDossier('a/b c');
  assert.equal(captured[0]?.url, `${BASE}/v1/candidate/a%2Fb%20c/dossier`);
});
