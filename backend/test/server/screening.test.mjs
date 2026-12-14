import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { runSyntheticScreening } from '../../dist/adapters/fake-screening.js';
import { createNotionCardPublisher } from '../../dist/adapters/notion-cards.js';
import { trialOwner } from '../../dist/contracts/index.js';
import { migrateScreeningJobs, screeningJobs } from '../../dist/persistence/screening-jobs.js';
import { screeningApprovals } from '../../dist/server/approval-workflow.js';
import { buildApp } from '../../dist/server/app.js';

const ownerHeader = `Bearer ${randomUUID()}`;
const otherHeader = `Bearer ${randomUUID()}`;
function authenticate(header) {
  if (header === ownerHeader) return 'synthetic-owner';
  if (header === otherHeader) return 'synthetic-other';
  return undefined;
}

const httpFixture = await loadFixture(process.env.HR_HTTP_FIXTURE);
const graphFixture = await loadFixture(process.env.HR_RUNNER_FIXTURE);
const reconciliationFixture = graphFixture ?? await loadFixture(
  new URL('../../../docs/contracts/graph-runner.v1.json', import.meta.url));
const cases = httpFixture?.post.examples;
const failedDossier = (httpFixture ?? await loadFixture(
  new URL('../../../docs/contracts/http.v1.json', import.meta.url))).get.examples.failed;
const duplicateIntake = {
  httpStatus: 409,
  body: { error: { code: 'idempotency_conflict', message: '이미 사용한 요청 키입니다.' } },
};
const forbiddenDossier = {
  httpStatus: 403,
  body: { error: { code: 'dossier_forbidden', message: '이 심사 결과를 조회할 권한이 없습니다.' } },
};
const sample = cases?.accept.request ?? {
  drive_file_id: 'synthetic-drive-resume-01',
  role: 'backend_developer',
  idempotency_key: 'demo-01',
};
let directory;
let database;
let pool;
let observer;
let app;
let endpoint;
let resume;
let started = false;
const waitToComplete = new Promise(resolve => { resume = resolve; });

async function loadFixture(path) {
  if (!path) return undefined;
  const fixture = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(fixture.fixtureStatus, 'provisional_example');
  assert.equal(fixture.synthetic, true);
  assert.equal(fixture.decisionRevision, 195);
  return fixture;
}

async function freePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  return port;
}

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hr-screening-'));
  const port = await freePort();
  const password = randomBytes(24).toString('hex');
  database = new EmbeddedPostgres({
    databaseDir: join(directory, 'db'),
    port,
    user: 'hr_test',
    password,
    persistent: true,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--locale=C'],
    postgresFlags: ['-h', '127.0.0.1', '-k', directory],
    onLog: () => {},
  });
  await database.initialise();
  await database.start();
  started = true;
  await database.createDatabase('screening_test');

  const connection = {
    host: '127.0.0.1', port, user: 'hr_test', password, database: 'screening_test',
    connectionTimeoutMillis: 1500, statement_timeout: 2000,
  };
  pool = new pg.Pool(connection);
  observer = new pg.Pool(connection);
  await migrateScreeningJobs(pool);
  const version = await observer.query('SELECT current_setting($1) AS version, current_database() AS database',
    ['server_version']);
  assert.equal(version.rows[0].database, 'screening_test');
  process.stdout.write(`PostgreSQL ${version.rows[0].version}, isolated database screening_test\n`);

  app = buildApp({
    pool,
    authenticate,
    async runScreening(job) {
      await waitToComplete;
      return runSyntheticScreening(job);
    },
  });
  endpoint = await app.listen({ host: '127.0.0.1', port: 0 });
});

after(async () => {
  resume();
  try {
    await app?.close();
  } finally {
    try {
      await Promise.all([pool?.end(), observer?.end()]);
    } finally {
      if (started) await database.stop();
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  }
});

async function send(path, { payload, authorization = ownerHeader, base = endpoint } = {}) {
  const headers = { authorization };
  if (payload) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${path}`, {
    method: payload ? 'POST' : 'GET',
    headers,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(3000),
  });
  return { httpStatus: response.status, body: await response.json() };
}

const postPath = '/v1/candidate/screen';
const dossierPath = id => `/v1/candidate/${id}/dossier`;

// Behavior: accepting valid screening input follows durable intake.
// Guarantees: a 202 thread is readable in a separate DB connection and through GET.
// Scope: fixture-mode JSON and the fake runner only; generated IDs are opaque.
test('persists before 202 and retrieves the same queued and completed thread', async () => {
  try {
    const accepted = await send(postPath, { payload: sample });
    assert.equal(accepted.httpStatus, 202);
    const threadId = accepted.body.thread_id;
    assert.match(threadId, /^[0-9a-f-]{36}$/i);
    if (cases) assert.deepEqual(accepted, withThread(cases.accept.response, threadId));

    const stored = await observer.query(
      'SELECT drive_file_id, role, completed_result FROM screening_jobs WHERE thread_id = $1', [threadId]);
    assert.deepEqual(stored.rows, [{ drive_file_id: sample.drive_file_id, role: sample.role, completed_result: null }]);

    const queued = await send(dossierPath(threadId));
    assert.equal(queued.httpStatus, 200);
    assert.equal(queued.body.thread_id, threadId);
    assert.equal(queued.body.status, 'queued');
    if (httpFixture) assert.deepEqual(queued, withThread(httpFixture.get.examples.queued, threadId));

    const unauthorized = await send(dossierPath(threadId), { authorization: otherHeader });
    assert.deepEqual(unauthorized, forbiddenDossier);
    if (httpFixture) assert.deepEqual(unauthorized, httpFixture.get.examples.forbidden);

    resume();
    for (let attempt = 0; attempt < 75; attempt++) {
      const snapshot = await send(dossierPath(threadId));
      assert.equal(snapshot.httpStatus, 200);
      if (snapshot.body.status === 'completed') {
        assert.equal(snapshot.body.thread_id, threadId);
        assert.ok(snapshot.body.finalDecision);
        assert.equal(snapshot.body.interviewQuestions.length, 3);
        assert.equal(snapshot.body.publication.status, 'not_requested');
        assert.equal(snapshot.body.publication.url, null);
        if (graphFixture) {
          const example = graphFixture.snapshots['completed-with-new-evidence'];
          assert.equal(snapshot.body.status, example.status);
          assert.equal(snapshot.body.interviewQuestions.length, example.state.interviewQuestions.length);
        }
        return;
      }
      await delay(20);
    }
    assert.fail('The synthetic decision was not saved before the polling deadline.');
  } finally {
    resume();
  }
});

function withThread(example, threadId) {
  return { ...example, body: { ...example.body, thread_id: threadId } };
}

const reconciledState = reconciliationFixture.snapshots['completed-with-new-evidence'].state;
const { techReview, hrReview, peerRounds, conflictReasons, reconciliationAttempts } = reconciledState;
const reconciledHistory = { techReview, hrReview, peerRounds, conflictReasons, reconciliationAttempts };

async function submitRunnerResult(runScreening, jobsPool = pool) {
  const cards = syntheticCards();
  const server = buildApp({ pool: jobsPool, authenticate, runScreening, cardPublisher: cards });
  let threadId;
  try {
    const base = await server.listen({ host: '127.0.0.1', port: 0 });
    const accepted = await send(postPath, { base, payload: { ...sample, idempotency_key: randomUUID() } });
    assert.equal(accepted.httpStatus, 202);
    threadId = accepted.body.thread_id;
    assert.ok(threadId);
  } finally {
    await server.close(); // Wait for the accepted job to finish before reading through the other server.
  }
  assert.deepEqual(cards.queries, []);
  assert.deepEqual(cards.creates, []);
  return threadId;
}

// A completed reconciliation retains its exact evidence and review history on the same thread.
for (const [name, completedResult] of [
  ['with contract evidence', async () => reconciledState],
  ['with document-page evidence', async job => ({ ...await runSyntheticScreening(job), ...reconciledHistory })],
]) {
  test(`stores and returns a completed reconciliation ${name}`, async () => {
    let expected;
    const threadId = await submitRunnerResult(async job => {
      expected = await completedResult(job);
      return expected;
    });
    const result = await send(dossierPath(threadId));
    assert.equal(result.httpStatus, 200);
    assert.equal(result.body.thread_id, threadId);
    assert.equal(result.body.status, 'completed');
    assert.equal(result.body.isConsensus, true);
    assert.equal(result.body.reconciliationAttempts, 1);
    assert.equal(result.body.peerRounds.length, 2);
    for (const [field, value] of Object.entries(expected)) {
      assert.deepEqual(result.body[field], value, field);
    }
    assert.deepEqual(result.body.publication,
      { status: 'not_requested', key: null, pageId: null, url: null, error: null });
    const stored = await observer.query('SELECT completed_result FROM screening_jobs WHERE thread_id = $1', [threadId]);
    assert.deepEqual(stored.rows, [{ completed_result: expected }]);
  });
}

// Legacy JSON predates the review history fields and must still produce the same completed response.
test('retrieves a legacy stored completion without review history', async () => {
  const threadId = randomUUID();
  const evidenceIds = ['legacy-evidence'];
  const legacy = {
    resumeFacts: [{
      id: evidenceIds[0], kind: 'document_claim', statement: 'Legacy synthetic evidence.',
      source: { documentId: 'legacy-resume', page: 1 },
    }],
    isConsensus: true,
    finalDecision: { code: 'advance_to_interview', version: 'legacy-decision', evidenceIds },
    interviewQuestions: [
      { text: 'Which API did you implement?', evidenceIds },
      { text: 'How did you test it?', evidenceIds },
      { text: 'How did you verify the result?', evidenceIds },
    ],
  };
  await observer.query(
    `INSERT INTO screening_jobs (thread_id, owner_id, idempotency_key, drive_file_id, role, completed_result)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [threadId, authenticate(ownerHeader), randomUUID(), sample.drive_file_id, sample.role, JSON.stringify(legacy)]);
  assert.deepEqual(await send(dossierPath(threadId)), {
    httpStatus: 200,
    body: {
      thread_id: threadId,
      status: 'completed',
      ...legacy,
      techReview: null,
      hrReview: null,
      peerRounds: [],
      conflictReasons: [],
      reconciliationAttempts: 0,
      publication: { status: 'not_requested', key: null, pageId: null, url: null, error: null },
      error: null,
    },
  });
});

// A runner exception becomes the public failed response, even after the accepting server closes.
test('retrieves a durable failed dossier after the screening runner throws', async () => {
  const threadId = await submitRunnerResult(async () => {
    throw new Error('Private runner detail');
  });
  assert.deepEqual(await send(dossierPath(threadId)), withThread(failedDossier, threadId));
});

function rejectFailureWrites(count) {
  return {
    failureWrites: 0,
    async query(sql, values) {
      if (sql.startsWith('UPDATE screening_jobs SET execution_failed = true')) {
        this.failureWrites++;
        if (this.failureWrites <= count) throw new Error('Synthetic database write timeout');
      }
      return pool.query(sql, values);
    },
  };
}

// A temporary write failure must not hide the failed outcome or rerun the screening.
test('retrieves a failed dossier after the first execution failure write rejects', async () => {
  const jobsPool = rejectFailureWrites(1);
  let runnerCalls = 0;
  const threadId = await submitRunnerResult(async () => {
    runnerCalls++;
    throw new Error('Private runner detail');
  }, jobsPool);

  assert.equal(jobsPool.failureWrites, 2);
  assert.equal(runnerCalls, 1);
  assert.deepEqual(await send(dossierPath(threadId)), withThread(failedDossier, threadId));
});

test('stops after three attempts when each execution failure write rejects', async () => {
  const jobsPool = rejectFailureWrites(3);
  const threadId = await submitRunnerResult(async () => {
    throw new Error('Private runner detail');
  }, jobsPool);

  assert.equal(jobsPool.failureWrites, 3);
  const result = await send(dossierPath(threadId));
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.thread_id, threadId);
  assert.equal(result.body.status, 'queued');
  assert.equal(result.body.error, null);
});

// Invalid sources and supplied history fail the job without creating a completed result.
for (const [name, mutateResult] of [
  ['nonpositive document page', result => { result.resumeFacts[0].source.page = 0; }],
  ['malformed recorded round', result => { result.peerRounds[0].techReview.change = 42; }],
  ['partial review history', result => { delete result.hrReview; }],
  ['reconciliation beyond the limit', result => { result.reconciliationAttempts = 3; }],
]) {
  test(`reports a failed dossier for a runner result with a ${name}`, async () => {
    const runnerResult = structuredClone(reconciledState);
    runnerResult.resumeFacts = [runnerResult.resumeFacts[0]];
    mutateResult(runnerResult);
    const threadId = await submitRunnerResult(async () => runnerResult);
    assert.deepEqual(await send(dossierPath(threadId)), withThread(failedDossier, threadId));
    const stored = await observer.query('SELECT completed_result FROM screening_jobs WHERE thread_id = $1', [threadId]);
    assert.deepEqual(stored.rows, [{ completed_result: null }]);
  });
}

// One requester can use a request key once, including when requests arrive together.
test('rejects same-owner duplicate keys and keeps one durable intake', async () => {
  const payload = { ...sample, idempotency_key: randomUUID() };
  const responses = await Promise.all([send(postPath, { payload }), send(postPath, { payload })]);
  assert.deepEqual(responses.map(response => response.httpStatus).sort(), [202, 409]);
  const accepted = responses.find(response => response.httpStatus === 202);
  const duplicate = responses.find(response => response.httpStatus === 409);
  assert.deepEqual(duplicate, duplicateIntake);
  if (cases) assert.deepEqual(duplicate, cases.replay.response);

  const stored = await observer.query('SELECT thread_id FROM screening_jobs WHERE idempotency_key = $1',
    [payload.idempotency_key]);
  assert.deepEqual(stored.rows, [{ thread_id: accepted.body.thread_id }]);
  const changed = await send(postPath, { payload: { ...payload, drive_file_id: 'synthetic-other-resume' } });
  assert.deepEqual(changed, duplicateIntake);
  if (cases) assert.deepEqual(changed, cases['key-conflict'].response);
});

for (const [example, reuseKey, requester] of [
  ['same-file-role-new-key', false, ownerHeader],
  ['same-key-different-requester', true, otherHeader],
]) {
  test(`accepts ${example}`, async () => {
    const original = { ...sample, idempotency_key: randomUUID() };
    const first = await send(postPath, { payload: original });
    assert.equal(first.httpStatus, 202);
    const payload = { ...original, idempotency_key: reuseKey ? original.idempotency_key : randomUUID() };
    const accepted = await send(postPath, { payload, authorization: requester });
    assert.equal(accepted.httpStatus, 202);
    assert.match(accepted.body.thread_id, /^[0-9a-f-]{36}$/i);
    assert.notEqual(accepted.body.thread_id, first.body.thread_id);
    if (cases) assert.deepEqual(accepted, withThread(cases[example].response, accepted.body.thread_id));
    const stored = await observer.query(
      'SELECT thread_id, drive_file_id, role FROM screening_jobs WHERE thread_id = $1',
      [accepted.body.thread_id]);
    assert.deepEqual(stored.rows, [{
      thread_id: accepted.body.thread_id, drive_file_id: original.drive_file_id, role: original.role,
    }]);
  });
}

test('invalid requests return 400 without storing a job', async () => {
  const idempotencyKey = randomUUID();
  const payload = { ...(cases?.['invalid-request'].request ?? sample), drive_file_id: '', idempotency_key: idempotencyKey };
  const invalid = await send(postPath, { payload });
  assert.equal(invalid.httpStatus, 400);
  assert.equal(invalid.body.error.code, 'invalid_request');
  if (cases) assert.deepEqual(invalid, cases['invalid-request'].response);
  const stored = await observer.query('SELECT thread_id FROM screening_jobs WHERE idempotency_key = $1', [idempotencyKey]);
  assert.deepEqual(stored.rows, []);
});

// Behavior: intake rejects text that the PostgreSQL text columns cannot store.
// Guarantee: embedded NUL yields 400, with no saved row and the database still reachable.
for (const field of ['drive_file_id', 'role', 'idempotency_key']) {
  test(`rejects an embedded NUL in ${field} before storage`, async () => {
    const before = await observer.query('SELECT count(*) FROM screening_jobs');
    const payload = { ...sample, idempotency_key: randomUUID() };
    payload[field] += String.fromCharCode(0) + 'suffix';
    const response = await send(postPath, { payload });
    assert.equal(response.httpStatus, 400, JSON.stringify(response.body));
    assert.equal(response.body.error.code, 'invalid_request');
    assert.equal(response.body.thread_id, undefined);
    const after = await observer.query('SELECT count(*) FROM screening_jobs');
    assert.deepEqual(after.rows, before.rows);
  });
}

for (const field of ['drive_file_id', 'role', 'idempotency_key']) {
  for (const [surrogate, codeUnit] of [['high', 0xD800], ['low', 0xDC00]]) {
    test(`rejects a lone ${surrogate} surrogate in ${field} before storage`, async () => {
      const before = await observer.query('SELECT count(*) FROM screening_jobs');
      const payload = { ...sample, idempotency_key: randomUUID() };
      payload[field] += String.fromCharCode(codeUnit) + 'suffix';
      const response = await send(postPath, { payload });
      assert.equal(response.httpStatus, 400, JSON.stringify(response.body));
      assert.equal(response.body.error.code, 'invalid_request');
      assert.equal(response.body.thread_id, undefined);
      const after = await observer.query('SELECT count(*) FROM screening_jobs');
      assert.deepEqual(after.rows, before.rows);
    });
  }
}

test('preserves Hangul and supplementary characters and rejects a duplicate key', async () => {
  const payload = {
    drive_file_id: '합성지원서-🧪',
    role: '백엔드-🛠',
    idempotency_key: `합성접수-🧪-${randomUUID()}`,
  };
  const first = await send(postPath, { payload });
  assert.equal(first.httpStatus, 202);
  assert.ok(first.body.thread_id);
  const replay = await send(postPath, { payload });
  assert.deepEqual(replay, duplicateIntake);
  const stored = await observer.query(
    'SELECT thread_id, drive_file_id, role, idempotency_key FROM screening_jobs WHERE idempotency_key = $1',
    [payload.idempotency_key]);
  assert.deepEqual(stored.rows, [{ thread_id: first.body.thread_id, ...payload }]);
});

test('distinguishes missing dossier and unauthenticated access', async () => {
  const path = dossierPath(randomUUID());
  const missing = await send(path);
  assert.equal(missing.httpStatus, 404);
  assert.equal(missing.body.error.code, 'dossier_not_found');
  const denied = await send(path, { authorization: 'Bearer invalid-test-token' });
  assert.deepEqual(denied, forbiddenDossier);
  if (httpFixture) {
    assert.deepEqual(missing, httpFixture.get.examples['not-found']);
    assert.deepEqual(denied, httpFixture.get.examples.forbidden);
  }
});

test('returns 503 without a thread identifier when PostgreSQL cannot confirm the insert', async () => {
  const unavailable = new pg.Pool({ host: '127.0.0.1', port: await freePort(), connectionTimeoutMillis: 500 });
  const offlineApp = buildApp({ pool: unavailable, authenticate });
  try {
    const response = await offlineApp.inject({
      method: 'POST', url: postPath, headers: { authorization: ownerHeader }, payload: sample,
    });
    const failure = { httpStatus: response.statusCode, body: response.json() };
    assert.equal(failure.httpStatus, 503);
    assert.equal(failure.body.error.code, 'intake_unavailable');
    assert.equal(failure.body.thread_id, undefined);
    if (cases) assert.deepEqual(failure, cases['intake-unavailable'].response);
  } finally {
    await offlineApp.close();
    await unavailable.end();
  }
});

const adminHeader = `Bearer ${randomUUID()}`;
const verifiedAdminId = 'synthetic-verified-admin-01';
const evidenceId = 'synthetic-evidence';
const conflictId = 'synthetic-conflict';
const heldResult = graphFixture?.snapshots.held ?? {
  status: 'needs_review',
  state: {
    resumeFacts: [{
      id: evidenceId, kind: 'document_claim', statement: 'Synthetic evidence for administrator review.',
      source: { documentId: 'synthetic-drive-resume-01', page: 1 },
    }],
    techReview: { recommendation: 'advance_to_interview', reason: 'Synthetic technical review.', evidenceIds: [evidenceId] },
    hrReview: { recommendation: 'hold_for_compensation', reason: 'Synthetic HR review.', evidenceIds: [evidenceId] },
    peerRounds: [],
    conflictReasons: [{ id: conflictId, reason: 'Synthetic conflict.', resolved: false, evidenceIds: [evidenceId] }],
    reconciliationAttempts: 2,
    isConsensus: false,
    finalDecision: null,
    interviewQuestions: [],
  },
  adminReviewRequest: {
    conflictId,
    reason: '합성 사례의 직급 확인 여부가 미합의 상태입니다.',
    checks: [{ id: 'synthetic-admin-check', question: '직급을 확인해 주세요.', evidenceIds: [evidenceId] }],
    evidenceIds: [evidenceId],
  },
};
const publishedExample = httpFixture?.get.examples['admin-approved-published'];
const approvalPage = {
  pageId: 'synthetic-approval-card-01', url: 'https://notion.example/synthetic-approval-card-01',
};
const finalPage = {
  pageId: 'synthetic-admin-final-card-01', url: 'https://notion.example/synthetic-admin-final-card-01',
};

function syntheticCards(loseResponse, beforeCreate) {
  const shown = new Map();
  const creates = [];
  const queries = [];
  return {
    creates,
    queries,
    reveal: key => shown.set(key, true),
    async find(kind, key) {
      queries.push({ kind, key });
      if (!shown.get(key)) return null;
      return kind === 'approval' ? approvalPage : finalPage;
    },
    async create(card) {
      if (beforeCreate) await beforeCreate(card);
      creates.push(card);
      const losesResponse = card.kind === loseResponse;
      shown.set(card.key, !losesResponse);
      if (losesResponse) throw new Error('Synthetic gateway lost a create response.');
      return card.kind === 'approval' ? approvalPage : finalPage;
    },
  };
}

async function openApprovalServer(context, cardPublisher, result = heldResult) {
  const server = buildApp({
    pool,
    authenticate,
    async verifyAdmin(authorization) {
      return authorization === adminHeader ? verifiedAdminId : undefined;
    },
    async runScreening() { return result; },
    cardPublisher,
  });
  let closing;
  const close = () => closing ??= server.close();
  context.after(close);
  const base = await server.listen({ host: '127.0.0.1', port: 0 });
  return { request: (path, options) => send(path, { ...options, base }), close };
}

async function startHeld(request, cardStatus = 'published') {
  const accepted = await request(postPath, { payload: { ...sample, idempotency_key: randomUUID() } });
  assert.equal(accepted.httpStatus, 202);
  const threadId = accepted.body.thread_id;
  for (let attempt = 0; attempt < 40; attempt++) {
    const held = await request(dossierPath(threadId));
    assert.equal(held.httpStatus, 200);
    if (held.body.status === 'needs_review' && held.body.adminReview?.card?.status === cardStatus) return held;
    await delay(25);
  }
  assert.fail(`The synthetic hold never reached approval-card status ${cardStatus}.`);
}

const approvalPath = id => `/v1/candidate/${id}/admin-approval`;

function approvalEvent(review, eventId) {
  const expected = graphFixture ? publishedExample?.body : undefined;
  return {
    eventId: eventId ?? expected?.adminReview.approval.eventId ?? randomUUID(),
    requestKey: review.requestKey,
    action: 'approve',
    finalDecision: expected?.finalDecision ?? {
      code: 'advance_with_admin_approval', version: 'synthetic-admin-decision-v1',
      reason: '합성 사례에서 면접만 명시적으로 승인했습니다.',
      evidenceIds: heldResult.adminReviewRequest.evidenceIds,
    },
    ...(expected ? { interviewQuestions: expected.interviewQuestions } : {}),
  };
}

function withApprovalKeys(example, threadId) {
  const result = withThread(example, threadId);
  const oldThreadId = example.body.thread_id;
  result.body.adminReview = {
    ...result.body.adminReview,
    requestKey: result.body.adminReview.requestKey.replace(oldThreadId, threadId),
  };
  if (result.body.publication.key) {
    result.body.publication = {
      ...result.body.publication,
      key: result.body.publication.key.replace(oldThreadId, threadId),
    };
  }
  return result;
}

// A hold delivers one review card. An authenticated applicant is not an approver.
test('waits for verified explicit approval, then publishes once on concurrent and later retries', async context => {
  let atFinalCreate;
  const publisher = syntheticCards(undefined, async card => {
    if (card.kind === 'final') atFinalCreate = await request(dossierPath(threadId));
  });
  const { request } = await openApprovalServer(context, publisher);
  const held = await startHeld(request);
  const { thread_id: threadId, adminReview, publication } = held.body;
  const approval = approvalEvent(adminReview);
  if (httpFixture && graphFixture) {
    assert.deepEqual(held, withApprovalKeys(httpFixture.get.examples.held, threadId));
  }
  assert.equal(adminReview.status, 'pending_approval');
  assert.equal(adminReview.approval, null);
  assert.equal(held.body.finalDecision, null);
  assert.equal(publication.status, 'not_requested');
  assert.equal(publication.url, null);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval']);
  const [card] = publisher.creates;
  assert.equal(card.key, adminReview.requestKey);
  const text = card.sections.join('\n');
  assert.ok(text.includes(adminReview.reason));
  for (const check of adminReview.checks) assert.ok(text.includes(check.question));
  for (const id of adminReview.evidenceIds) assert.ok(text.includes(id));

  const notManager = await request(approvalPath(threadId), { payload: approval });
  assert.equal(notManager.httpStatus, 403);
  const wrongCard = await request(approvalPath(threadId), {
    authorization: adminHeader, payload: { ...approval, requestKey: 'synthetic-different-approval-card' },
  });
  assert.equal(wrongCard.httpStatus, 409);
  const noApproval = await request(approvalPath(threadId), {
    authorization: adminHeader, payload: { ...approval, action: 'inspect' },
  });
  assert.equal(noApproval.httpStatus, 400);
  assert.deepEqual(await request(dossierPath(threadId)), held);
  assert.equal(publisher.creates.length, 1);

  const submit = payload => request(approvalPath(threadId), { authorization: adminHeader, payload });
  const simultaneous = await Promise.all([submit(approval), submit(approval)]);
  assert.ok(simultaneous.every(response => response.httpStatus === 200));
  assert.equal(atFinalCreate?.httpStatus, 200);
  assert.deepEqual(atFinalCreate.body.adminReview.approval, { eventId: approval.eventId, verifiedAdminId });
  assert.deepEqual(atFinalCreate.body.finalDecision, approval.finalDecision);
  assert.equal(atFinalCreate.body.publication.url, null);
  const published = await request(dossierPath(threadId));
  const { adminReview: approved, publication: final, finalDecision } = published.body;
  assert.equal(published.httpStatus, 200);
  assert.equal(published.body.status, 'completed');
  assert.equal(published.body.isConsensus, false);
  assert.deepEqual(published.body.conflictReasons, held.body.conflictReasons);
  assert.equal(approved.status, 'approved');
  assert.deepEqual(approved.approval, { eventId: approval.eventId, verifiedAdminId });
  assert.deepEqual(finalDecision, approval.finalDecision);
  assert.deepEqual(final, {
    status: 'published', key: `${threadId}:${approval.finalDecision.version}`, ...finalPage, error: null,
  });
  assert.notEqual(final.key, approved.requestKey);
  assert.notEqual(final.pageId, approved.card.pageId);
  if (publishedExample && graphFixture) assert.deepEqual(published, withApprovalKeys(publishedExample, threadId));
  assert.deepEqual(await submit(approval), published);
  assert.equal((await submit({ ...approval, eventId: randomUUID() })).httpStatus, 409);
  assert.equal((await submit({
    ...approval, finalDecision: { ...approval.finalDecision, version: 'changed-synthetic-version' },
  })).httpStatus, 409);
  assert.deepEqual(publisher.creates.map(item => item.kind), ['approval', 'final']);
});

test('recovers a final card after a lost response without creating another card across server restart', async context => {
  const publisher = syntheticCards('final');
  const server = await openApprovalServer(context, publisher);
  const held = await startHeld(server.request);
  const threadId = held.body.thread_id;
  const approval = approvalEvent(held.body.adminReview, randomUUID());
  const credentials = { authorization: adminHeader, payload: approval };
  assert.equal((await server.request(approvalPath(threadId), credentials)).httpStatus, 200);
  const pending = await server.request(dossierPath(threadId));
  assert.deepEqual(pending.body.finalDecision, approval.finalDecision);
  assert.deepEqual(pending.body.adminReview.approval, { eventId: approval.eventId, verifiedAdminId });
  assert.equal(pending.body.publication.status, 'pending_confirmation');
  assert.equal(pending.body.publication.url, null);
  const key = pending.body.publication.key;
  assert.equal(key, `${threadId}:${approval.finalDecision.version}`);
  await server.close();

  const restarted = await openApprovalServer(context, publisher);
  const unseen = await restarted.request(approvalPath(threadId), credentials);
  assert.equal(unseen.httpStatus, 200);
  assert.equal(unseen.body.publication.status, 'pending_confirmation');
  assert.equal(unseen.body.publication.key, key);
  assert.equal(unseen.body.publication.url, null);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval', 'final']);

  publisher.reveal(key);
  const confirmed = await restarted.request(approvalPath(threadId), credentials);
  assert.equal(confirmed.httpStatus, 200);
  assert.deepEqual(confirmed.body.publication, { status: 'published', key, ...finalPage, error: null });
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval', 'final']);
  assert.ok(publisher.queries.some(query => query.kind === 'final' && query.key === key));
});

test('recovers an unconfirmed review card from repeated hold delivery without publishing a final card', async context => {
  const publisher = syntheticCards('approval');
  const { request } = await openApprovalServer(context, publisher);
  const held = await startHeld(request, 'pending_confirmation');
  const { thread_id: threadId, adminReview } = held.body;
  const approval = approvalEvent(adminReview, randomUUID());
  const noCard = await request(approvalPath(threadId), { authorization: adminHeader, payload: approval });
  assert.equal(noCard.httpStatus, 409);

  const { screeningJobs } = await import('../../dist/persistence/screening-jobs.js');
  const { screeningApprovals } = await import('../../dist/server/approval-workflow.js');
  const workflow = screeningApprovals(screeningJobs(pool), publisher);
  await workflow.recordHeld(threadId, heldResult);
  const unseen = await request(dossierPath(threadId));
  assert.deepEqual(unseen, held);
  assert.equal(publisher.creates.length, 1);

  publisher.reveal(adminReview.requestKey);
  await workflow.recordHeld(threadId, heldResult);
  await workflow.recordHeld(threadId, heldResult);
  const confirmed = await request(dossierPath(threadId));
  assert.equal(confirmed.body.status, 'needs_review');
  assert.equal(confirmed.body.adminReview.status, 'pending_approval');
  assert.deepEqual(confirmed.body.adminReview.card, { status: 'published', ...approvalPage });
  assert.equal(confirmed.body.adminReview.approval, null);
  assert.equal(confirmed.body.finalDecision, null);
  assert.equal(confirmed.body.publication.status, 'not_requested');
  assert.equal(confirmed.body.publication.url, null);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval']);
});

// A lost create response leaves approval waiting until the existing card can be confirmed.
// Only a verified request for that card may trigger recovery. Same-event retries publish once.
test('recovers a review card through approval HTTP retries after its create response is lost', async context => {
  const { promise: attemptedCreate, resolve: observeCreate } = Promise.withResolvers();
  const publisher = syntheticCards('approval', card => {
    if (card.kind === 'approval') observeCreate(true);
  });
  const find = publisher.find;
  let lookupUnavailable = false;
  publisher.find = async (kind, key) => {
    const card = await find(kind, key);
    if (kind === 'approval' && lookupUnavailable) throw new Error('Synthetic card lookup unavailable.');
    return card;
  };
  const { request } = await openApprovalServer(context, publisher);
  const held = await startHeld(request, 'pending_confirmation');
  const createWaitMs = 2000;
  const deadline = setTimeout(() => observeCreate(false), createWaitMs);
  const createStarted = await attemptedCreate;
  clearTimeout(deadline);
  assert.ok(createStarted, `Approval card creation did not start within ${createWaitMs} ms.`);
  const { thread_id: threadId, adminReview } = held.body;
  const route = approvalPath(threadId);
  const approval = approvalEvent(adminReview, randomUUID());
  const submit = payload => request(route, { authorization: adminHeader, payload });

  const lookupsBeforeRetries = publisher.queries.length;
  assert.equal((await request(route, { payload: approval })).httpStatus, 403);
  assert.equal((await submit({ ...approval, requestKey: 'synthetic-different-approval-card' })).httpStatus, 409);
  const finalDecision = { ...approval.finalDecision, evidenceIds: ['synthetic-missing-evidence'] };
  const invalidEvidence = await submit({ ...approval, finalDecision });
  assert.equal(publisher.queries.length, lookupsBeforeRetries);

  assert.equal((await submit(approval)).httpStatus, 409);
  publisher.reveal(adminReview.requestKey);
  lookupUnavailable = true;
  assert.equal((await submit(approval)).httpStatus, 409);
  assert.deepEqual(await request(dossierPath(threadId)), held);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval']);

  lookupUnavailable = false;
  const retries = await Promise.all([submit(approval), submit(approval)]);
  assert.deepEqual(retries.map(response => response.httpStatus), [200, 200]);
  assert.equal(invalidEvidence.httpStatus, 400);
  const published = await request(dossierPath(threadId));
  assert.equal(published.body.status, 'completed');
  assert.deepEqual(published.body.adminReview.card, { status: 'published', ...approvalPage });
  assert.deepEqual(published.body.adminReview.approval, { eventId: approval.eventId, verifiedAdminId });
  assert.deepEqual(published.body.finalDecision, approval.finalDecision);
  assert.deepEqual(published.body.publication, {
    status: 'published', key: `${threadId}:${approval.finalDecision.version}`, ...finalPage, error: null,
  });
  assert.deepEqual(await submit(approval), published);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval', 'final']);
});

async function trialDeliveryFixture(kind) {
  const jobs = screeningJobs(pool);
  const threadId = await jobs.accept(trialOwner, { ...sample, idempotency_key: randomUUID() });
  if (kind === 'approval') {
    await jobs.hold(threadId, heldResult);
    return { jobs, threadId, key: `${threadId}:admin-review:v1` };
  }
  const result = await runSyntheticScreening({ threadId, driveFileId: sample.drive_file_id, role: sample.role });
  await jobs.complete(threadId, result);
  return { jobs, threadId, key: `${threadId}:${result.finalDecision.version}` };
}

async function pendingClaims(threadId) {
  const { rows } = await observer.query(
    'SELECT card_kind, claimed_at FROM trial_card_claims_pending WHERE thread_id = $1', [threadId],
  );
  return rows;
}

for (const kind of ['approval', 'final']) {
  test(`identifies a ${kind} claim interrupted before create and never re-creates it`, async () => {
    const { jobs, threadId, key } = await trialDeliveryFixture(kind);
    const publisher = syntheticCards();
    const stopped = screeningApprovals({
      ...jobs,
      async claimCard(id, cardKind) {
        assert.equal(await jobs.claimCard(id, cardKind), true);
        throw new Error('Interrupted immediately after the durable claim');
      },
    }, publisher);

    const before = (await observer.query('SELECT clock_timestamp() AS now')).rows[0].now;
    await assert.rejects(stopped.deliverTrial(threadId), /Interrupted immediately after the durable claim/);
    assert.equal(publisher.creates.length, 0);
    const [claim] = await pendingClaims(threadId);
    const after = (await observer.query('SELECT clock_timestamp() AS now')).rows[0].now;
    assert.equal(claim.card_kind, kind);
    assert.ok(claim.claimed_at >= before && claim.claimed_at <= after);

    const restarted = screeningApprovals(screeningJobs(observer), publisher);
    await restarted.deliverTrial(threadId);
    await restarted.deliverTrial(threadId);
    assert.deepEqual(publisher.queries.slice(1), [{ kind, key }, { kind, key }]);
    assert.equal(publisher.creates.length, 0);
    assert.deepEqual(await pendingClaims(threadId), [claim], 'Lookup does not renew claim age');
  });

  test(`reconciles a lost ${kind} create response by lookup and clears the pending claim`, async () => {
    const { jobs, threadId, key } = await trialDeliveryFixture(kind);
    const publisher = syntheticCards(kind);
    await screeningApprovals(jobs, publisher).deliverTrial(threadId);
    assert.equal(publisher.creates.length, 1);
    const [claim] = await pendingClaims(threadId);
    assert.equal(claim.card_kind, kind);
    assert.ok(claim.claimed_at instanceof Date);

    const restarted = screeningApprovals(screeningJobs(observer), publisher);
    await restarted.deliverTrial(threadId);
    assert.deepEqual(await pendingClaims(threadId), [claim]);
    publisher.reveal(key);
    await restarted.deliverTrial(threadId);
    await restarted.deliverTrial(threadId);
    assert.equal(publisher.creates.length, 1);
    assert.deepEqual((await jobs.find(threadId))[`${kind}_card`], kind === 'approval' ? approvalPage : finalPage);
    assert.deepEqual(await pendingClaims(threadId), []);
  });
}

test('keeps legacy trial claims visible with unknown age and excludes normal confirmation', async () => {
  const legacy = await trialDeliveryFixture('approval');
  // Simulate the boolean-only claim written by the pre-migration server.
  await observer.query('UPDATE screening_jobs SET approval_card_claimed = true WHERE thread_id = $1', [legacy.threadId]);
  await migrateScreeningJobs(pool);
  assert.deepEqual(await pendingClaims(legacy.threadId), [{ card_kind: 'approval', claimed_at: null }]);
  const publisher = syntheticCards();
  await screeningApprovals(legacy.jobs, publisher).deliverTrial(legacy.threadId);
  assert.equal(publisher.creates.length, 0);

  const normal = await trialDeliveryFixture('approval');
  await screeningApprovals(normal.jobs, publisher).deliverTrial(normal.threadId);
  assert.equal(publisher.creates.length, 1);
  assert.deepEqual((await normal.jobs.find(normal.threadId)).approval_card, approvalPage);
  assert.deepEqual(await pendingClaims(normal.threadId), []);
});

test('cannot reuse an accepted administrator event to approve another case', async context => {
  const publisher = syntheticCards();
  const { request } = await openApprovalServer(context, publisher);
  const first = await startHeld(request);
  const second = await startHeld(request);
  const approval = approvalEvent(first.body.adminReview, randomUUID());
  const accepted = await request(approvalPath(first.body.thread_id), { authorization: adminHeader, payload: approval });
  assert.equal(accepted.httpStatus, 200);
  assert.equal(accepted.body.adminReview.status, 'approved');

  const replay = await request(approvalPath(second.body.thread_id), {
    authorization: adminHeader, payload: { ...approval, requestKey: second.body.adminReview.requestKey },
  });
  assert.equal(replay.httpStatus, 409);
  assert.deepEqual(await request(dossierPath(second.body.thread_id)), second);
  assert.equal(publisher.creates.filter(card => card.kind === 'final').length, 1);
});

test('accepts a valid long Korean approval reason while keeping the intake body limit', async context => {
  const { request } = await openApprovalServer(context, syntheticCards());
  const held = await startHeld(request);
  const event = approvalEvent(held.body.adminReview, randomUUID());
  event.finalDecision = { ...event.finalDecision, reason: '가'.repeat(1_400) };
  assert.ok(Buffer.byteLength(JSON.stringify(event)) > 4_096);
  const approved = await request(approvalPath(held.body.thread_id), { authorization: adminHeader, payload: event });
  assert.equal(approved.httpStatus, 200);
  assert.equal(approved.body.finalDecision.reason, event.finalDecision.reason);
  const oversizedIntake = await request(postPath, { payload: { ...sample, role: '가'.repeat(1_400) } });
  assert.equal(oversizedIntake.httpStatus, 413);
});

test('uses the stored UUID to bind approval and final keys on uppercase route aliases', async context => {
  const publisher = syntheticCards();
  const { request } = await openApprovalServer(context, publisher);
  const held = await startHeld(request);
  const threadId = held.body.thread_id;
  const alias = threadId.toUpperCase();
  assert.notEqual(alias, threadId);
  const event = approvalEvent(held.body.adminReview, randomUUID());
  const forged = await request(approvalPath(alias), {
    authorization: adminHeader, payload: { ...event, requestKey: event.requestKey.replace(threadId, alias) },
  });
  assert.equal(forged.httpStatus, 409);
  assert.deepEqual(publisher.creates.map(card => card.kind), ['approval']);
  const credentials = { authorization: adminHeader, payload: event };
  assert.equal((await request(approvalPath(alias), credentials)).httpStatus, 200);
  const published = await request(dossierPath(threadId));
  const key = `${threadId}:${event.finalDecision.version}`;
  assert.equal(published.body.publication.key, key);
  assert.deepEqual(publisher.creates.filter(card => card.kind === 'final').map(card => card.key), [key]);
  assert.deepEqual(await request(approvalPath(threadId), credentials), published);
});

test('reports an oversized Notion approval card as failed before claiming a create', async context => {
  const factIds = Array.from({ length: 100 }, (_, index) => `oversized-evidence-${index}`.padEnd(250, 'x'));
  const checks = Array.from({ length: 20 }, (_, index) => ({
    id: `oversized-check-${index}`, question: '이 근거를 검토해 주세요.',
    evidenceIds: factIds.slice((index % 5) * 20, (index % 5 + 1) * 20),
  }));
  const statement = '가'.repeat(1_500);
  const oversizedResult = {
    ...heldResult,
    state: {
      ...heldResult.state,
      resumeFacts: factIds.map(id => ({ id, kind: 'synthetic', statement, source: {} })),
      techReview: null, hrReview: null, peerRounds: [],
      conflictReasons: [{
        id: heldResult.adminReviewRequest.conflictId, reason: '합성 미합의', resolved: false, evidenceIds: [factIds[0]],
      }],
    },
    adminReviewRequest: { ...heldResult.adminReviewRequest, checks, evidenceIds: [factIds[0]] },
  };
  assert.ok(Buffer.byteLength(statement) * factIds.length +
    checks.reduce((total, check) => total + Buffer.byteLength(check.evidenceIds.join(', ')), 0) > 500_000);
  let createCalls = 0;
  const publisher = createNotionCardPublisher({
    token: 'synthetic-notion-token',
    approvalDataSourceId: '11111111111141118111111111111111',
    finalDataSourceId: '22222222222242228222222222222222',
    async fetch(url) {
      if (!String(url).endsWith('/query')) {
        createCalls += 1;
        return new Response(null, { status: 500 });
      }
      return Response.json({ object: 'list', results: [], has_more: false, next_cursor: null });
    },
  });
  const { request, close } = await openApprovalServer(context, publisher, oversizedResult);
  const accepted = await request(postPath, { payload: { ...sample, idempotency_key: randomUUID() } });
  assert.equal(accepted.httpStatus, 202);
  await close();
  const threadId = accepted.body.thread_id;
  const restarted = await openApprovalServer(context, publisher, oversizedResult);
  const held = await restarted.request(dossierPath(threadId));
  assert.equal(held.body.status, 'needs_review');
  assert.equal(createCalls, 0);
  const stored = await observer.query('SELECT approval_card_claimed FROM screening_jobs WHERE thread_id = $1', [threadId]);
  assert.equal(stored.rows[0].approval_card_claimed, false);
  assert.deepEqual(held.body.adminReview.card, { status: 'failed', pageId: null, url: null });
  assert.equal(held.body.resumeFacts.length, 100);
  assert.equal(held.body.publication.status, 'not_requested');
  assert.equal(held.body.finalDecision, null);
  const approval = approvalEvent(held.body.adminReview, randomUUID());
  assert.equal((await restarted.request(approvalPath(threadId), { authorization: adminHeader, payload: approval })).httpStatus, 409);
  assert.equal(createCalls, 0);
});

test('puts stored interview questions on the final card when approval provides none', async context => {
  const questions = [{ text: '기존 심사에서 저장한 질문입니다.', evidenceIds: heldResult.adminReviewRequest.evidenceIds }];
  const publisher = syntheticCards();
  const result = { ...heldResult, state: { ...heldResult.state, interviewQuestions: questions } };
  const { request } = await openApprovalServer(context, publisher, result);
  const held = await startHeld(request);
  const event = approvalEvent(held.body.adminReview, randomUUID());
  delete event.interviewQuestions;
  const approved = await request(approvalPath(held.body.thread_id), { authorization: adminHeader, payload: event });
  assert.equal(approved.httpStatus, 200);
  assert.deepEqual(approved.body.interviewQuestions, questions);
  const final = publisher.creates.find(card => card.kind === 'final');
  assert.ok(final?.sections.some(section => section.includes(questions[0].text)));
});
