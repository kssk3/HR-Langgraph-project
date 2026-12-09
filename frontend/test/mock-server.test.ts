// F4 로컬 모의 서버 테스트. 실제 HTTP 포트로 띄운 모의 서버를 기존 F3 호출부(createApiClient)로만 호출한다.
// 예시 위치: 환경 변수 CONTRACTS_DIR, 없으면 저장소 루트의 docs/contracts.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createApiClient, DEFAULT_ERROR_MESSAGES, type ApiClient } from '../src/lib/api.ts';
import { loadFixtures, startMockServer, type RunningMockServer } from '../mock/server.ts';
import { MOCK_HEADERS, SCENARIOS, type Scenario } from '../mock/handler.ts';

const contractsDir = process.env['CONTRACTS_DIR'] ?? resolve(import.meta.dirname, '../../docs/contracts');
const fixtures = loadFixtures(contractsDir);
const http: any = fixtures.http;
const post = http.post.examples;
const get = http.get.examples;
const OWNER: string = post.accept.requesterId;
const OTHER: string = post['same-key-different-requester'].requesterId;

let server: RunningMockServer;
before(async () => {
  server = await startMockServer({ fixtures, port: 0 });
});
after(async () => {
  await server.close();
});

// 요청자와 시나리오는 모의 서버 전용 헤더로 보낸다. F3 호출부 코드는 바꾸지 않고 fetch만 감싼다.
function client(requester: string, scenario?: Scenario): ApiClient {
  const wrapped: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(MOCK_HEADERS.requester, requester);
    if (scenario !== undefined) headers.set(MOCK_HEADERS.scenario, scenario);
    return fetch(input, { ...init, headers });
  };
  return createApiClient({ baseUrl: server.url, fetch: wrapped });
}

async function reset() {
  const response = await fetch(`${server.url}/__mock/reset`, { method: 'POST' });
  assert.equal(response.status, 204);
}

// 예시 본문의 기준 thread_id를 실제 작업 ID로 바꾼 기댓값(publication.key 같은 파생 값 포함).
const FIXTURE_THREAD: string = get.queued.body.thread_id;
function fixtureBody(name: string, threadId: string) {
  return JSON.parse(JSON.stringify(get[name].body).replaceAll(FIXTURE_THREAD, threadId));
}

async function submit(c: ApiClient, request: unknown = post.accept.request) {
  const result = await c.submitScreening(request as never);
  assert.equal(result.ok, true, result.ok ? '' : result.error.message);
  if (!result.ok) throw new Error('unreachable');
  return result.data.thread_id;
}

async function walk(c: ApiClient, threadId: string, steps: number) {
  const seen: unknown[] = [];
  for (let i = 0; i < steps; i += 1) {
    const result = await c.getDossier(threadId);
    assert.equal(result.ok, true, result.ok ? '' : `${result.error.kind}: ${result.error.message}`);
    if (result.ok) seen.push(result.data);
  }
  return seen;
}

test('fixture release is the one the mock was written for', () => {
  assert.equal(http.fixtureVersion, '1.0.0');
  assert.equal(http.decisionRevision, 195);
  assert.equal(http.synthetic, true);
});

test('server listens on loopback only', () => {
  assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+$/);
});

// --- 상태 전이 ---
test('accepted → processing → published with Notion URL (default scenario)', async () => {
  await reset();
  const c = client(OWNER);
  const threadId = await submit(c);
  assert.equal(threadId, post.accept.response.body.thread_id);
  const seen = await walk(c, threadId, 4);
  assert.deepEqual(seen, [
    fixtureBody('queued', threadId),
    fixtureBody('processing', threadId),
    fixtureBody('published', threadId),
    fixtureBody('published', threadId), // 마지막 상태에 머문다
  ]);
  const last: any = seen.at(-1);
  assert.equal(last.publication.status, 'published');
  assert.ok(last.publication.url);
});

test('processing → needs_review keeps the open conflict and admin review evidence', async () => {
  await reset();
  const c = client(OWNER, 'held');
  const threadId = await submit(c);
  const seen: any[] = await walk(c, threadId, 4);
  assert.deepEqual(seen.map((d) => d.status), ['queued', 'processing', 'needs_review', 'needs_review']);
  const held = seen[2];
  assert.deepEqual(held, fixtureBody('held', threadId));
  assert.ok(held.conflictReasons.some((r: any) => !r.resolved));
  assert.equal(held.adminReview.status, 'pending_approval');
  assert.ok(held.adminReview.checks.length > 0);
  const factIds = new Set(held.resumeFacts.map((f: any) => f.id));
  for (const id of held.adminReview.evidenceIds) assert.ok(factIds.has(id), id);
  // 승인 전에는 최종 판정도 최종 카드도 없다.
  assert.equal(held.finalDecision, null);
  assert.equal(held.publication.status, 'not_requested');
});

test('held job moves to admin-approved published only after the mock approval call', async () => {
  await reset();
  const c = client(OWNER, 'held');
  const threadId = await submit(c);
  const approve = () => fetch(`${server.url}/__mock/threads/${threadId}/approve`, { method: 'POST' });
  assert.equal((await approve()).status, 409); // 아직 보류를 보여 주지 않았다
  await walk(c, threadId, 3);
  assert.equal((await approve()).status, 204);
  const [approved]: any[] = await walk(c, threadId, 1);
  assert.deepEqual(approved, fixtureBody('admin-approved-published', threadId));
  assert.equal(approved.adminReview.status, 'approved');
  assert.equal(approved.publication.status, 'published');
  assert.equal((await approve()).status, 409); // 두 번 승인하지 않는다
  // 새 작업 ID에도 발행 키가 그 작업 ID로 맞춰진다.
  const other = await submit(c, { ...post.accept.request, idempotency_key: 'mock-held-02' });
  assert.match(other, /^thread-mock-\d{4}$/);
  const [, , heldOther]: any[] = await walk(c, other, 3);
  assert.ok(heldOther.adminReview.requestKey.startsWith(`${other}:`));
});

test('publication pending: completed with a decision but no final URL yet', async () => {
  await reset();
  const c = client(OWNER, 'publication-pending');
  const threadId = await submit(c);
  const seen: any[] = await walk(c, threadId, 3);
  const last = seen[2];
  assert.deepEqual(last, fixtureBody('publication-pending', threadId));
  assert.equal(last.publication.status, 'pending_confirmation');
  assert.equal(last.publication.url, null);
  assert.ok(last.publication.key);
});

test('publication failed and graph failure scenarios end in their fixture states', async () => {
  await reset();
  const pf = client(OWNER, 'publication-failed');
  const t1 = await submit(pf);
  assert.deepEqual((await walk(pf, t1, 3))[2], fixtureBody('publication-failed', t1));

  const f = client(OWNER, 'failed');
  const t2 = await submit(f, { ...post.accept.request, idempotency_key: 'mock-failed-01' });
  const seen: any[] = await walk(f, t2, 3);
  assert.deepEqual(seen.map((d) => d.status), ['queued', 'failed', 'failed']);
  assert.deepEqual(seen[1], fixtureBody('failed', t2));
});

test('every scenario only serves fixture bodies the F3 client accepts', async () => {
  await reset();
  for (const [i, scenario] of SCENARIOS.entries()) {
    const c = client(OWNER, scenario);
    const threadId = await submit(c, { ...post.accept.request, idempotency_key: `mock-all-${i}` });
    const seen = await walk(c, threadId, 4);
    for (const body of seen) {
      const matches = Object.keys(get).filter((name) => get[name].httpStatus === 200 && JSON.stringify(fixtureBody(name, threadId)) === JSON.stringify(body));
      assert.equal(matches.length, 1, `${scenario}: served body is not exactly one fixture`);
    }
  }
});

test('approval is refused for jobs that are not held, and malformed ids are 404', async () => {
  await reset();
  const c = client(OWNER);
  const threadId = await submit(c);
  await walk(c, threadId, 3);
  assert.equal((await fetch(`${server.url}/__mock/threads/${threadId}/approve`, { method: 'POST' })).status, 409);
  assert.equal((await fetch(`${server.url}/__mock/threads/%E0/approve`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${server.url}/v1/candidate/%E0/dossier`, { headers: { [MOCK_HEADERS.requester]: OWNER } })).status, 404);
});

test('oversized body is 413 and the server keeps answering', async () => {
  await reset();
  const response = await fetch(`${server.url}/v1/candidate/screen`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [MOCK_HEADERS.requester]: OWNER },
    body: JSON.stringify({ ...post.accept.request, padding: 'x'.repeat(1024 * 1024 + 1) }),
  });
  assert.equal(response.status, 413);
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await submit(client(OWNER)), post.accept.response.body.thread_id);
});

// --- 중복 접수: 결정 195 (같은 요청자·같은 키는 내용과 관계없이 409) ---
test('same requester reusing a key gets 409 for the same and a different payload, and no new job', async () => {
  await reset();
  const c = client(OWNER);
  const threadId = await submit(c);
  for (const name of ['replay', 'key-conflict']) {
    const result = await c.submitScreening(post[name].request);
    assert.equal(result.ok, false, name);
    if (result.ok) return;
    assert.equal(result.error.kind, 'conflict');
    assert.equal(result.error.httpStatus, 409);
    assert.equal(result.error.code, post[name].response.body.error.code);
    assert.equal(result.error.message, DEFAULT_ERROR_MESSAGES.conflict);
  }
  // 거절된 요청은 기존 작업의 진행을 바꾸지 않는다.
  assert.deepEqual(await walk(c, threadId, 1), [fixtureBody('queued', threadId)]);
  const jobs = await (await fetch(`${server.url}/__mock/jobs`)).json();
  assert.equal(jobs.count, 1);
});

test('409 body carries the error only, with no thread_id', async () => {
  await reset();
  await submit(client(OWNER));
  const response = await fetch(`${server.url}/v1/candidate/screen`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [MOCK_HEADERS.requester]: OWNER },
    body: JSON.stringify(post.replay.request),
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), post.replay.response.body);
});

test('a new key, or another requester with the same key, is accepted as a new job', async () => {
  await reset();
  const first = await submit(client(OWNER));
  const newKey = await submit(client(OWNER), post['same-file-role-new-key'].request);
  const other = await submit(client(OTHER), post['same-key-different-requester'].request);
  assert.equal(newKey, post['same-file-role-new-key'].response.body.thread_id);
  assert.equal(other, post['same-key-different-requester'].response.body.thread_id);
  assert.equal(new Set([first, newKey, other]).size, 3);
});

test('requests that are not stored do not use up the key', async () => {
  await reset();
  const c = client(OWNER);
  const invalid = await c.submitScreening(post['invalid-request'].request);
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.error.kind, 'invalid_request');
    assert.equal(invalid.error.message, post['invalid-request'].response.body.error.message);
  }
  const unavailable = await client(OWNER, 'intake-unavailable').submitScreening(post['intake-unavailable'].request);
  assert.equal(unavailable.ok, false);
  if (!unavailable.ok) {
    assert.equal(unavailable.error.kind, 'server');
    assert.equal(unavailable.error.httpStatus, 503);
  }
  // 저장되지 않았으므로 같은 키로 다시 보내면 접수된다.
  assert.equal(await submit(c), post.accept.response.body.thread_id);
});

// --- 조회 오류 ---
test('another requester gets 403 with the exact Korean guidance and does not advance the job', async () => {
  await reset();
  const threadId = await submit(client(OWNER));
  const result = await client(OTHER).getDossier(threadId);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'forbidden');
  assert.equal(result.error.httpStatus, 403);
  assert.equal(result.error.message, '이 심사 결과를 조회할 권한이 없습니다.');
  assert.deepEqual(await walk(client(OWNER), threadId, 1), [fixtureBody('queued', threadId)]);
});

test('403 body is the fixture error body only', async () => {
  await reset();
  const threadId = await submit(client(OWNER));
  const response = await fetch(`${server.url}/v1/candidate/${threadId}/dossier`, { headers: { [MOCK_HEADERS.requester]: OTHER } });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), get.forbidden.body);
});

test('missing thread gets 404 not_found', async () => {
  await reset();
  const result = await client(OWNER).getDossier('thread-synthetic-missing-99');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'not_found');
  assert.equal(result.error.httpStatus, 404);
  assert.equal(result.error.code, get['not-found'].body.error.code);
});

// --- 모의 서버 자체의 입력 처리 ---
test('unknown mock scenario is rejected, not replaced with a default', async () => {
  await reset();
  const response = await fetch(`${server.url}/v1/candidate/screen`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [MOCK_HEADERS.requester]: OWNER, [MOCK_HEADERS.scenario]: 'synthetic-unknown' },
    body: JSON.stringify(post.accept.request),
  });
  assert.equal(response.status, 400);
  const jobs = await (await fetch(`${server.url}/__mock/jobs`)).json();
  assert.equal(jobs.count, 0);
});

test('non-JSON body and missing fields are 400 invalid_request', async () => {
  await reset();
  for (const body of ['not json', JSON.stringify({ drive_file_id: 'x', role: 'r' }), JSON.stringify([])]) {
    const response = await fetch(`${server.url}/v1/candidate/screen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [MOCK_HEADERS.requester]: OWNER },
      body,
    });
    assert.equal(response.status, 400, body);
    assert.equal((await response.json()).error.code, 'invalid_request');
  }
});

test('requests without a requester header are 401, not attributed to someone', async () => {
  await reset();
  const anonymous = createApiClient({ baseUrl: server.url });
  const result = await anonymous.submitScreening(post.accept.request);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.kind, 'unauthorized');
  const threadId = await submit(client(OWNER));
  const read = await anonymous.getDossier(threadId);
  assert.equal(read.ok, false);
  if (!read.ok) assert.equal(read.error.kind, 'unauthorized');
});

test('unknown route and wrong method are 404 and 405', async () => {
  assert.equal((await fetch(`${server.url}/v1/unknown`)).status, 404);
  assert.equal((await fetch(`${server.url}/v1/candidate/screen`)).status, 405);
});

// F4-REV-01: 실제 서버(backend/src/server/contracts.ts intakeText)는 입력 문자열 앞뒤 공백을 지운 뒤 키를 비교한다.
test('space-padded key from the same requester is the same key: 409 without thread_id', async () => {
  await reset();
  const first = await submit(client(OWNER));
  for (const key of [' demo-01', 'demo-01 ', '\tdemo-01\n']) {
    const response = await fetch(`${server.url}/v1/candidate/screen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [MOCK_HEADERS.requester]: OWNER },
      body: JSON.stringify({ ...post.accept.request, idempotency_key: key }),
    });
    assert.equal(response.status, 409, JSON.stringify(key));
    assert.deepEqual(await response.json(), post.replay.response.body);
  }
  const padded = await client(OWNER).submitScreening({ ...post.accept.request, idempotency_key: '  demo-01  ' });
  assert.equal(padded.ok, false);
  if (!padded.ok) assert.equal(padded.error.kind, 'conflict');
  // 다른 요청자는 공백을 붙인 같은 키로도 새 작업을 받는다.
  const other = await submit(client(OTHER), { ...post.accept.request, idempotency_key: ' demo-01 ' });
  assert.notEqual(other, first);
  const jobs = await (await fetch(`${server.url}/__mock/jobs`)).json();
  assert.equal(jobs.count, 2);
});

test('padded file id and role are trimmed like the real server', async () => {
  await reset();
  const threadId = await submit(client(OWNER), { drive_file_id: ' synthetic-drive-resume-01 ', role: 'backend_developer ', idempotency_key: ' demo-01' });
  // 공백을 지우면 계약 accept 예시와 같은 요청이므로 예시 thread_id를 받는다.
  assert.equal(threadId, post.accept.response.body.thread_id);
  const blank = await client(OWNER).submitScreening({ ...post.accept.request, idempotency_key: '   ' });
  assert.equal(blank.ok, false);
  if (!blank.ok) assert.equal(blank.error.kind, 'invalid_request');
});

// F4-REV-02: 나눠 보내는 본문이 제한을 넘으면 클라이언트가 JSON 413을 받아야 한다.
// 업로드를 끝내지 않은 채 기다리는 경우와 끝까지 보내는 경우를 여러 번 돌린다(수정 전에는 끝까지 보내면 절반가량 응답을 못 받았다).
function chunkedUpload(finish: boolean, chunkSize: number): Promise<{ status: number; type: string | undefined; body: string }> {
  const url = new URL('/v1/candidate/screen', server.url);
  return new Promise((done, fail) => {
    const req = httpRequest(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked', [MOCK_HEADERS.requester]: OWNER },
    });
    const timer = setTimeout(() => {
      req.destroy();
      fail(new Error(`no 413 within 3000 ms (finish=${finish}, chunk=${chunkSize})`));
    }, 3000);
    req.on('response', (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => {
        clearTimeout(timer);
        req.destroy();
        done({ status: res.statusCode ?? 0, type: res.headers['content-type'], body });
      });
    });
    req.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    const chunk = 'x'.repeat(chunkSize);
    const total = Math.ceil((1.5 * 1024 * 1024) / chunkSize);
    req.write('{"padding":"');
    let sent = 0;
    const pump = () => {
      while (sent < total) {
        sent += 1;
        if (!req.write(chunk)) {
          req.once('drain', pump);
          return;
        }
      }
      if (finish) req.end('"}'); // finish=false면 end()를 부르지 않는다(업로드가 끝나지 않은 상태).
    };
    pump();
  });
}

test('chunked upload over the limit gets JSON 413 whether or not the upload finishes, then the server still accepts', async () => {
  await reset();
  for (let round = 0; round < 4; round += 1) {
    for (const finish of [false, true]) {
      for (const chunkSize of [16 * 1024, 64 * 1024, 256 * 1024]) {
        const result = await chunkedUpload(finish, chunkSize);
        assert.equal(result.status, 413);
        assert.equal(result.type, 'application/json; charset=utf-8');
        assert.equal(JSON.parse(result.body).error.code, 'payload_too_large');
      }
    }
  }
  const jobs = await (await fetch(`${server.url}/__mock/jobs`)).json();
  assert.equal(jobs.count, 0);
  assert.equal(await submit(client(OWNER)), post.accept.response.body.thread_id);
});
