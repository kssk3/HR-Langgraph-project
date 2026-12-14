import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer, connect as connectTcp } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { createScreeningRunner } from '../../dist/graph/runner.js';
import { mapResult } from '../../dist/server/graph-result.js';
import { makeGraphScreening } from '../../dist/adapters/graph-screening.js';
import { syntheticGraphDeps } from '../../dist/adapters/synthetic-graph-deps.js';
import { migrateScreeningJobs, screeningJobs } from '../../dist/persistence/screening-jobs.js';
import { isClaimLost, openScreeningRunner } from '../../dist/persistence/screening-runner.js';
import { processNextScreening } from '../../dist/server/screening-worker.js';

import { trialProviders } from '../fixtures/trial-provider.mjs';

const backend = fileURLToPath(new URL('../../', import.meta.url));
const token = randomBytes(20).toString('hex');
const publicKey = 'trace-test-public';
const secretKey = 'trace-test-private';
const requests = [];
const collector = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  requests.push({ path: request.url, body: Buffer.concat(chunks).toString('utf8') });
  response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
});

let directory;
let database;
let databaseUrl;
let collectorUrl;

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

async function freePort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise(resolve => server.close(resolve));
  return port;
}

before(async () => {
  collectorUrl = `http://127.0.0.1:${await listen(collector)}`;
  directory = await mkdtemp(join(tmpdir(), 'hr-trace-api-'));
  const port = await freePort();
  const password = randomBytes(24).toString('hex');
  const candidate = new EmbeddedPostgres({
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
  await candidate.initialise();
  await candidate.start();
  database = candidate;
  await database.createDatabase('screening_test');
  databaseUrl = `postgresql://hr_test:${password}@127.0.0.1:${port}/screening_test`;
});

after(async () => {
  try {
    await database?.stop();
  } finally {
    if (collector.listening) {
      const closed = once(collector, 'close');
      collector.close();
      collector.closeAllConnections();
      await closed;
    }
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

function launch(port, tracing, extraEnv = {}) {
  const child = spawn(process.execPath, ['dist/server/main.js'], {
    cwd: backend,
    env: {
      HR_SYNTHETIC_MODE: '1',
      HR_SYNTHETIC_TOKEN: token,
      HR_LANGFUSE_TRACING: tracing,
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      LANGFUSE_BASE_URL: collectorUrl,
      LANGFUSE_PUBLIC_KEY: publicKey,
      LANGFUSE_SECRET_KEY: secretKey,
      LANGFUSE_OTEL_COMPRESSION: 'none',
      ...extraEnv,
    },
    timeout: extraEnv.HR_EXTERNAL_TRIAL === '1' ? 30_000 : 12_000,
    killSignal: 'SIGKILL',
  });
  const closed = once(child, 'close');
  let output = '';
  child.stdout.setEncoding('utf8').on('data', part => { output += part; });
  child.stderr.setEncoding('utf8').on('data', part => { output += part; });
  return { child, closed, output: () => output };
}

async function waitFor(observe) {
  const deadline = performance.now() + 8500;
  while (performance.now() < deadline) {
    const value = await observe();
    if (value) return value;
    await delay(25);
  }
  assert.fail('Timed out waiting for the synthetic API');
}

async function completeScreening(tracing, extraEnv) {
  const port = await freePort();
  const { child, closed, output } = launch(port, tracing, extraEnv);
  const target = `http://127.0.0.1:${port}/v1/candidate`;
  const intake = {
    role: 'trace-private-role',
    drive_file_id: 'trace-private-document',
    idempotency_key: `trace-private-idempotency-${randomBytes(8).toString('hex')}`,
  };
  const authorization = `Bearer ${token}`;
  let threadId;
  try {
    await waitFor(() => output().includes('Server listening'));
    const accepted = await fetch(`${target}/screen`, {
      method: 'POST',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify(intake),
      signal: AbortSignal.timeout(2000),
    });
    assert.equal(accepted.status, 202);
    ({ thread_id: threadId } = await accepted.json());
    const result = await waitFor(async () => {
      const response = await fetch(`${target}/${threadId}/dossier`, {
        headers: { authorization },
        signal: AbortSignal.timeout(1000),
      });
      assert.equal(response.status, 200);
      const dossier = await response.json();
      return dossier.status === 'completed' && dossier;
    });
    assert.equal(result.finalDecision.code, 'advance_to_interview');
  } finally {
    child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null]);
  }
  const logged = output().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  const saved = logged.find(entry => entry.event === 'screening.result_saved');
  assert.match(saved?.requestId ?? '', /^[0-9a-f-]{36}$/);
  return { privateFields: [threadId, ...Object.values(intake)], saved };
}

test('exports one safe synthetic screening span when the API opts in', async () => {
  const requestStart = requests.length;
  const { privateFields, saved } = await completeScreening('1');
  const newRequests = requests.slice(requestStart);
  assert.equal(newRequests.length, 1);
  const [exported] = newRequests;
  assert.equal(exported.path, '/api/public/otel/v1/traces');
  const spans = JSON.parse(exported.body).resourceSpans.flatMap(resource =>
    resource.scopeSpans.flatMap(scope => scope.spans));
  assert.equal(spans.length, 1);
  const [span] = spans;
  assert.equal(span.name, 'run-synthetic-screening');
  assert.match(span.traceId, /^[0-9a-f]{32}$/);
  assert.equal(saved.traceId, span.traceId);
  assert.equal(Boolean(span.parentSpanId), false);
  assert.ok(BigInt(span.endTimeUnixNano) >= BigInt(span.startTimeUnixNano));
  const attrs = new Map(span.attributes.map(({ key, value }) => [key, value.stringValue]));
  assert.equal(attrs.get('langfuse.environment'), 'hr-synthetic');
  assert.equal(attrs.get('langfuse.observation.type'), 'span');
  assert.deepEqual(JSON.parse(attrs.get('langfuse.observation.output')), { code: 'complete' });
  for (const value of [
    ...privateFields, token, secretKey, 'local-synthetic',
    'advance_to_interview', 'Which task API did you implement?',
  ]) {
    assert.equal(exported.body.includes(value), false);
  }
});

test('does not export a trace while the API flag is off even with Langfuse keys', async () => {
  const requestStart = requests.length;
  const { saved } = await completeScreening('0');
  assert.equal(saved.traceId, undefined);
  assert.equal(requests.length, requestStart);
});

test('default synthetic startup ignores invalid trial-only settings', async () => {
  const { saved } = await completeScreening('0', {
    HR_TRIAL_DRIVE_FILE_ID: 'invalid/trial/file',
    HR_TRIAL_GOOGLE_CREDENTIALS_FILE: '/nonexistent/trial-fixture.json',
    HR_TRIAL_ADMIN_TOKEN: 'invalid-trial-fixture-token',
    OPENAI_API_KEY: '',
  });
  assert.equal(saved.traceId, undefined);
});

test('rejects enabled tracing with incomplete settings before opening the API', async () => {
  const port = await freePort();
  const { closed, output } = launch(port, '1', { LANGFUSE_SECRET_KEY: '' });
  assert.deepEqual(await closed, [1, null]);
  assert.match(output(), /Langfuse tracing/);
  assert.doesNotMatch(output(), /Server listening/);
});

const syntheticLog = { info() {}, error() {} };

test('accepts a held graph over HTTP and persists its evidence and rounds', async () => {
  const port = await freePort();
  const { child, closed, output } = launch(port, '0');
  const base = `http://127.0.0.1:${port}/v1/candidate`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  try {
    await waitFor(() => output().includes('Server listening'));
    const payload = { role: 'synthetic_hold', drive_file_id: 'held-document', idempotency_key: 'hold-once' };
    const submit = () => fetch(`${base}/screen`, {
      method: 'POST', headers, body: JSON.stringify(payload), signal: AbortSignal.timeout(2000),
    });
    const submitted = await submit();
    assert.equal(submitted.status, 202);
    const { thread_id: threadId } = await submitted.json();
    assert.equal((await submit()).status, 409);
    const held = await waitFor(async () => {
      const response = await fetch(`${base}/${threadId}/dossier`, { headers, signal: AbortSignal.timeout(1000) });
      assert.equal(response.status, 200);
      const value = await response.json();
      return value.status !== 'queued' && value;
    });
    assert.equal(held.thread_id, threadId);
    assert.equal(held.status, 'needs_review');
    assert.equal(held.reconciliationAttempts, 2);
    assert.equal(held.peerRounds.length, 3);
    assert.equal(held.peerRounds[0].conflictId, null);
    assert.equal(held.peerRounds[1].conflictId, held.adminReview.conflictId);
    assert.equal(held.peerRounds[1].hrReview.recommendation, 'hold_for_review');
    const conflict = held.conflictReasons.find(item => item.id === held.adminReview.conflictId);
    assert.equal(conflict.resolved, false);
    assert.ok(held.adminReview.evidenceIds.every(id => held.resumeFacts.some(fact => fact.id === id)));
    assert.equal(held.publication.status, 'not_requested');
  } finally {
    child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null]);
  }
});

test('two workers cannot enter the same graph while a result is uncommitted', async () => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const runner = await openScreeningRunner(databaseUrl, syntheticGraphDeps);
  let releaseRun;
  const paused = new Promise(resolve => { releaseRun = resolve; });
  let gotClaim;
  const claimed = new Promise(resolve => { gotClaim = resolve; });
  let active;
  try {
    const { accept, find } = screeningJobs(pool);
    const threadId = await accept('worker-test', {
      drive_file_id: 'worker-document', role: 'backend_developer', idempotency_key: 'worker-claim',
    });
    const run = makeGraphScreening(runner, 'v1', mapResult);
    active = processNextScreening(pool, syntheticLog, async job => {
      gotClaim(job.threadId);
      await paused;
      return run(job);
    }, work => work());
    assert.equal(await Promise.race([claimed, active]), threadId);
    const taken = await processNextScreening(pool, syntheticLog,
      async () => assert.fail('The second worker entered the locked graph'), work => work());
    assert.equal(taken, false);
    releaseRun();
    assert.equal(await active, true);
    const stored = (await find(threadId)).completed_result;
    assert.equal(stored.peerRounds.length, 1);
    assert.equal(stored.interviewQuestions.length, 3);
    for (const { evidenceIds } of stored.interviewQuestions) {
      assert.ok(evidenceIds.length > 0);
      assert.ok(evidenceIds.every(id => stored.resumeFacts.some(fact => fact.id === id)));
    }
  } finally {
    releaseRun();
    await active?.catch(() => {});
    await runner.close();
    await pool.end();
  }
});

test('resumes a checkpoint after a worker exits and PostgreSQL itself restarts', { timeout: 20000 },
  t => verifyRestartRecovery(t, false));

test('resumes saved consensus writes when the publish checkpoint was not committed', { timeout: 20000 },
  t => verifyRestartRecovery(t, true));

async function verifyRestartRecovery(t, holdPublishCheckpoint) {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => pool.end());
  await migrateScreeningJobs(pool);
  const ownerId = holdPublishCheckpoint ? 'worker-restart-pending' : 'worker-restart-committed';
  const jobs = screeningJobs(pool);
  const threadId = await jobs.accept(ownerId, {
    drive_file_id: 'restart-document', role: 'backend_developer', idempotency_key: 'worker-restart',
  });
  const saver = new PostgresSaver(pool);
  const graph = createScreeningRunner(syntheticGraphDeps, saver);
  const publicationChannel = 'branch:to:publish';

  async function pendingPublication() {
    const saved = await saver.getTuple({ configurable: { thread_id: threadId } });
    return saved?.pendingWrites?.some(([, channel]) => channel === publicationChannel);
  }

  async function assertInterruptedState() {
    const snapshot = await graph.read(threadId);
    assert.equal(snapshot.values.status, 'running');
    assert.ok(snapshot.values.resumeFacts.length > 0);
    assert.deepEqual(snapshot.next, []);
    assert.equal(await pendingPublication(), true);
  }

  const script = `
    import pg from 'pg';
    import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
    import { processNextScreening } from './dist/server/screening-worker.js';
    import { openScreeningRunner } from './dist/persistence/screening-runner.js';
    import { syntheticGraphDeps } from './dist/adapters/synthetic-graph-deps.js';
    import { makeGraphScreening } from './dist/adapters/graph-screening.js';
    import { mapResult } from './dist/server/graph-result.js';
    const mode = process.argv[1];
    if (mode === 'pause' && process.env.HOLD_PUBLISH_CHECKPOINT === '1') {
      const put = PostgresSaver.prototype.put;
      PostgresSaver.prototype.put = async function (config, checkpoint, metadata, versions) {
        // Leave the consensus writes durable while holding the next root checkpoint.
        if (!config.configurable?.checkpoint_ns && Object.hasOwn(versions, ${JSON.stringify(publicationChannel)})) {
          process.stdout.write('PUBLISH_CHECKPOINT_HELD\\n');
          await new Promise(() => {});
        }
        return put.call(this, config, checkpoint, metadata, versions);
      };
    }
    const deps = { ...syntheticGraphDeps,
      extractFacts: mode === 'resume' ? async () => { throw Error('Repeated document read'); } : syntheticGraphDeps.extractFacts,
      publish: async () => {
        process.stdout.write('PUBLISH_ENTERED\\n');
        if (mode === 'pause') await new Promise(() => {});
        return { url: 'https://notion.test/restart-card' };
      },
    };
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const runner = await openScreeningRunner(process.env.DATABASE_URL, deps);
    const run = makeGraphScreening(runner, 'v1', mapResult);
    const log = { info() {}, warn() {}, error() {} };
    try {
      // A database that has just restarted can refuse the first checkpoint read; the
      // worker then schedules a retry, so keep polling as the real worker loop does.
      for (let attempt = 0; attempt < 40; attempt++) {
        await processNextScreening(pool, log, run, work => work(), {
          limit: 5, baseDelayMs: 50, ownerId: process.env.OWNER_ID,
        });
        if (mode === 'pause') break;
        const { rows } = await pool.query(
          'SELECT completed_result IS NOT NULL OR execution_failed AS done FROM screening_jobs WHERE thread_id = $1',
          [process.env.THREAD_ID]);
        if (rows[0]?.done) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    } finally {
      await runner.close();
      await pool.end();
    }
  `;
  function spawnWorker(mode) {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, mode], {
      cwd: backend,
      env: {
        DATABASE_URL: databaseUrl, THREAD_ID: threadId, OWNER_ID: ownerId,
        HOLD_PUBLISH_CHECKPOINT: holdPublishCheckpoint ? '1' : '0',
      },
      timeout: 8000,
      killSignal: 'SIGKILL',
    });
    const closed = once(child, 'close');
    let output = '';
    child.stdout.setEncoding('utf8').on('data', part => { output += part; });
    return { child, closed, output: () => output };
  }
  const stopped = spawnWorker('pause');
  try {
    await waitFor(() => stopped.output().includes('PUBLISH_ENTERED'));
    if (holdPublishCheckpoint) {
      await waitFor(() => stopped.output().includes('PUBLISH_CHECKPOINT_HELD'));
      await waitFor(pendingPublication);
      await assertInterruptedState();
      t.diagnostic('Before SIGKILL: saved facts and publication write, running with no next node');
    } else {
      await waitFor(async () => (await graph.read(threadId)).next.includes('publish'));
    }
    assert.equal((await jobs.find(threadId)).completed_result, null);
  } finally {
    stopped.child.kill('SIGKILL');
    assert.deepEqual(await stopped.closed, [null, 'SIGKILL']);
  }

  // Discard idle clients before stopping the database.
  pool.on('error', () => {});
  await database.stop();
  await database.start();
  if (holdPublishCheckpoint) {
    await assertInterruptedState();
    t.diagnostic('After PostgreSQL restart: the same pending publication is recoverable');
  }
  const resumed = spawnWorker('resume');
  assert.deepEqual(await resumed.closed, [0, null]);
  const stored = await jobs.find(threadId);
  assert.equal(resumed.output().match(/PUBLISH_ENTERED/g)?.length, 1,
    `Expected one publication after restart, execution_failed=${stored.execution_failed}`);
  assert.equal(stored.completed_result?.finalDecision.code, 'advance_to_interview');
  assert.equal(stored.execution_failed, false);
  const replay = spawnWorker('resume');
  assert.deepEqual(await replay.closed, [0, null]);
  assert.equal(replay.output(), '');
}

test('returns saved published and held checkpoints without executing the graph again', async t => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => pool.end());
  const saver = new PostgresSaver(pool);
  const initial = await openScreeningRunner(databaseUrl, syntheticGraphDeps);
  t.after(() => initial.close());
  const restored = await openScreeningRunner(databaseUrl, {
    ...syntheticGraphDeps,
    extractFacts: () => assert.fail('Reread a document for a terminal checkpoint'),
    publish: () => assert.fail('Published again for a terminal checkpoint'),
  });
  t.after(() => restored.close());

  for (const [role, status] of [['backend_developer', 'published'], ['synthetic_hold', 'needs_review']]) {
    const threadId = randomBytes(16).toString('hex');
    const input = { caseId: threadId, driveFileId: 'terminal-document', role, policyVersion: 'v1' };
    const saved = await initial.run(threadId, input);
    assert.equal(saved.status, status);
    const config = { configurable: { thread_id: threadId } };
    const checkpoint = await saver.getTuple(config);
    assert.ok(checkpoint);
    assert.deepEqual(await restored.run(threadId, input), saved);
    assert.deepEqual(await saver.getTuple(config), checkpoint);
  }
});

test('retrieves a completed checkpoint without repeating publication after a write timeout', async t => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => pool.end());
  let publications = 0;
  const runner = await openScreeningRunner(databaseUrl, {
    ...syntheticGraphDeps,
    async publish(payload) {
      publications++;
      return syntheticGraphDeps.publish(payload);
    },
  });
  t.after(() => runner.close());
  const jobs = screeningJobs(pool);
  const threadId = await jobs.accept('worker-test', {
    drive_file_id: 'write-timeout-document', role: 'backend_developer', idempotency_key: 'write-timeout',
  });
  const run = makeGraphScreening(runner, 'v1', mapResult);
  const failingPool = {
    async connect() {
      const client = await pool.connect();
      return {
        on: client.on.bind(client),
        removeListener: client.removeListener.bind(client),
        release: client.release.bind(client),
        query(sql, parameters) {
          if (sql.startsWith('UPDATE screening_jobs SET completed_result')) {
            throw new Error('Synthetic result write timeout');
          }
          return client.query(sql, parameters);
        },
      };
    },
  };
  await assert.rejects(processNextScreening(failingPool, syntheticLog, run, work => work()),
    /Synthetic result write timeout/);
  const queued = await jobs.find(threadId);
  assert.equal(queued.completed_result, null);
  assert.equal(queued.execution_failed, false);

  assert.equal(await processNextScreening(pool, syntheticLog, run, work => work()), true);
  assert.equal((await jobs.find(threadId)).completed_result?.finalDecision.code, 'advance_to_interview');
  assert.equal(publications, 1);
});

async function checkpointRows(pool, threadId) {
  const { rows } = await pool.query(
    `SELECT (SELECT count(*) FROM checkpoints WHERE thread_id = $1)
          + (SELECT count(*) FROM checkpoint_writes WHERE thread_id = $1) AS total`, [threadId]);
  return Number(rows[0].total);
}

test('retries a checkpoint outage and fails only after the retry limit', { timeout: 20000 }, async t => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => pool.end());
  await migrateScreeningJobs(pool);

  // Only the checkpoint pool goes through this proxy, so the job database stays healthy.
  let blocked = false;
  const sockets = new Set();
  const proxy = createTcpServer(socket => {
    socket.on('error', () => {});
    if (blocked) return socket.destroy();
    const upstream = connectTcp(Number(new URL(databaseUrl).port), '127.0.0.1');
    upstream.on('error', () => {});
    for (const end of [socket, upstream]) {
      sockets.add(end);
      end.on('close', () => { sockets.delete(end); socket.destroy(); upstream.destroy(); });
    }
    socket.pipe(upstream).pipe(socket);
  });
  const checkpointUrl = new URL(databaseUrl);
  checkpointUrl.port = String(await listen(proxy));
  t.after(() => new Promise(resolve => {
    for (const end of sockets) end.destroy();
    proxy.close(resolve);
  }));
  const outage = () => { blocked = true; for (const end of sockets) end.destroy(); };

  const runner = await openScreeningRunner(checkpointUrl.href, syntheticGraphDeps);
  t.after(() => runner.close());
  const jobs = screeningJobs(pool);
  const run = makeGraphScreening(runner, 'v1', mapResult);
  const retry = { limit: 2, baseDelayMs: 50 };
  const process = () => processNextScreening(pool, syntheticLog, run, work => work(), retry);
  const state = async threadId => (await pool.query(
    `SELECT execution_failed, checkpoint_failures, completed_result IS NOT NULL AS completed
     FROM screening_jobs WHERE thread_id = $1`, [threadId])).rows[0];

  const recovered = await jobs.accept('worker-test', {
    drive_file_id: 'checkpoint-outage-document', role: 'backend_developer', idempotency_key: 'checkpoint-outage',
  });
  outage();
  assert.equal(await process(), true);
  assert.deepEqual(await state(recovered), { execution_failed: false, checkpoint_failures: 1, completed: false });
  assert.equal(await process(), false, 'The job waits for its retry time');
  blocked = false;
  await delay(80);
  assert.equal(await process(), true);
  assert.deepEqual(await state(recovered), { execution_failed: false, checkpoint_failures: 1, completed: true });

  const exhausted = await jobs.accept('worker-test', {
    drive_file_id: 'checkpoint-down-document', role: 'backend_developer', idempotency_key: 'checkpoint-down',
  });
  outage();
  assert.equal(await process(), true);
  await delay(80);
  assert.equal(await process(), true);
  assert.deepEqual(await state(exhausted), { execution_failed: true, checkpoint_failures: 1, completed: false });
});

test('stops a graph run at its next checkpoint once the job claim is lost', { timeout: 20000 }, async t => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  pool.on('error', () => {});
  t.after(() => pool.end());
  await migrateScreeningJobs(pool);
  let publications = 0;
  let enteredPublish;
  const publishing = new Promise(resolve => { enteredPublish = resolve; });
  let releasePublish;
  const released = new Promise(resolve => { releasePublish = resolve; });
  const runner = await openScreeningRunner(databaseUrl, {
    ...syntheticGraphDeps,
    async publish(payload) {
      if (++publications === 1) {
        enteredPublish();
        await released;
      }
      return syntheticGraphDeps.publish(payload);
    },
  });
  t.after(() => runner.close());
  const jobs = screeningJobs(pool);
  const threadId = await jobs.accept('worker-test', {
    drive_file_id: 'claim-lost-document', role: 'backend_developer', idempotency_key: 'claim-lost',
  });
  const run = makeGraphScreening(runner, 'v1', mapResult);
  let claimSignal;
  const first = processNextScreening(pool, syntheticLog, (job, signal) => {
    claimSignal = signal;
    return run(job, signal);
  }, work => work());
  first.catch(() => {});
  t.after(() => releasePublish());

  await publishing;
  // LangGraph stores the previous step's checkpoint in the background while publish
  // runs. Wait until those writes settle, so only writes after the abort can differ.
  let written = await checkpointRows(pool, threadId);
  for (let stable = 0; stable < 5;) {
    await delay(40);
    const now = await checkpointRows(pool, threadId);
    stable = now === written ? stable + 1 : 0;
    written = now;
  }
  await pool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE pid <> pg_backend_pid() AND query LIKE '%FOR UPDATE SKIP LOCKED%'`);
  await waitFor(() => claimSignal?.aborted);
  releasePublish();
  await assert.rejects(first, error => isClaimLost(error));
  assert.equal(await checkpointRows(pool, threadId), written, 'The fenced run wrote no checkpoint');
  const queued = await jobs.find(threadId);
  assert.equal(queued.completed_result, null);
  assert.equal(queued.execution_failed, false);

  assert.equal(await processNextScreening(pool, syntheticLog, run, work => work()), true);
  assert.equal((await jobs.find(threadId)).completed_result?.finalDecision.code, 'advance_to_interview');
});

test('external trial downloads a PDF, looks up pinned prompts, and recovers a lost final card response', async () => {
  const fileId = 'trial-pdf';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const credentials = join(directory, 'mock-service-account.json');
  await writeFile(credentials, JSON.stringify({
    type: 'service_account', client_email: 'fixture@project.example',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }), { mode: 0o600 });
  const provider = trialProviders({ publicKey, fileId });
  const fixture = createServer((req, res) => {
    if (req.url.includes('/prompts/') || req.url.startsWith('/fixture/')) provider.handle(req, res);
    else collector.emit('request', req, res);
  });
  const origin = `http://127.0.0.1:${await listen(fixture)}`;
  const port = await freePort();
  const requestStart = requests.length;
  const admin = randomBytes(20).toString('hex');
  const { child, closed, output } = launch(port, '0', {
    NODE_OPTIONS: '--import=./test/fixtures/trial-fetch.mjs',
    TRIAL_FIXTURE_URL: origin,
    LANGFUSE_BASE_URL: origin,
    HR_EXTERNAL_TRIAL: '1',
    HR_TRIAL_DRIVE_FILE_ID: fileId,
    HR_TRIAL_GOOGLE_CREDENTIALS_FILE: credentials,
    HR_TRIAL_OPENAI_MODEL: 'gpt-fixture',
    OPENAI_API_KEY: 'fixture-openai',
    HR_TRIAL_NOTION_TOKEN: 'fixture-notion',
    HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: '11111111-1111-4111-8111-111111111111',
    HR_TRIAL_NOTION_FINAL_DATA_SOURCE: '22222222-2222-4222-8222-222222222222',
    HR_TRIAL_ADMIN_TOKEN: admin,
  });
  const url = `http://127.0.0.1:${port}/v1/candidate`;
  const auth = { authorization: `Bearer ${token}` };
  const send = (path, body, headers = auth) => fetch(url + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(2000),
  });
  const intake = { drive_file_id: fileId, role: 'backend', idempotency_key: 'trial-key' };
  let threadId;
  try {
    await waitFor(() => output().includes('Server listening'));
    assert.equal((await send('/screen', { ...intake, drive_file_id: 'unlisted' })).status, 403);
    const response = await send('/screen', intake);
    assert.equal(response.status, 202);
    ({ thread_id: threadId } = await response.json());
    assert.equal((await send('/screen', intake)).status, 409);
    const read = async () => {
      const result = await fetch(`${url}/${threadId}/dossier`, { headers: auth, signal: AbortSignal.timeout(1000) });
      assert.equal(result.status, 200);
      return result.json();
    };
    const waiting = await waitFor(async () => {
      const dossier = await read();
      assert.notEqual(dossier.status, 'failed', JSON.stringify({ diagnostics: provider.diagnostics, downloads: provider.downloads, prompts: provider.prompts, models: provider.modelInputs.length }));
      return dossier.publication.status === 'pending_confirmation' && dossier;
    });
    assert.equal(waiting.status, 'completed');
    const final = await waitFor(async () => {
      const dossier = await read();
      return dossier.publication.status === 'published' && dossier;
    });
    assert.equal(final.resumeFacts[0].source.page, 1);
    assert.equal(final.resumeFacts[0].statement, 'Fixture-only message queue');
    assert.deepEqual(final.interviewQuestions.map(q => q.evidenceIds), [['pdf-1-1'], ['pdf-1-2'], ['pdf-1-3']]);
    assert.equal(final.publication.pageId, provider.cards.get(final.publication.key)?.id);
    assert.equal(provider.createCalls, 1);
    assert.equal(provider.cards.size, 1);
    assert.equal(provider.downloads, 1);
    assert.equal(provider.modelInputs.length, 4);
    assert.deepEqual(provider.prompts.map(p => `${p.name}:${p.version ?? p.label}`).sort(), [
      'screen-hr:5', 'screen-hr:5', 'screen-hr:production',
      'screen-tech:3', 'screen-tech:3', 'screen-tech:production',
    ]);
    assert.deepEqual(provider.diagnostics, []);
    provider.requestHold();
    const heldResponse = await send('/screen', { ...intake, idempotency_key: 'trial-hold' });
    assert.equal(heldResponse.status, 202);
    const { thread_id: heldId } = await heldResponse.json();
    const held = await waitFor(async () => {
      const res = await fetch(`${url}/${heldId}/dossier`, { headers: auth, signal: AbortSignal.timeout(1000) });
      const dossier = await res.json();
      assert.notEqual(dossier.status, 'failed', JSON.stringify({ diagnostics: provider.diagnostics, downloads: provider.downloads, prompts: provider.prompts, models: provider.modelInputs.length }));
      return dossier.adminReview?.card.status === 'published' && dossier;
    });
    assert.equal(held.status, 'needs_review');
    assert.equal(provider.createCalls, 2, 'One approval card, with no automatic final card on hold');
    const approvalPath = `/${heldId}/admin-approval`;
    const approval = {
      action: 'approve', requestKey: held.adminReview.requestKey, eventId: 'trial-approval',
      finalDecision: {
        code: 'advance_to_interview', version: 'final-trial-v1',
        reason: 'Verified the synthetic evidence', evidenceIds: ['pdf-1-1'],
      },
    };
    assert.equal((await send(approvalPath, approval)).status, 403);
    const adminAuth = { authorization: `Bearer ${admin}` };
    const approved = await send(approvalPath, approval, adminAuth);
    assert.equal(approved.status, 200);
    const dossier = await approved.json();
    assert.equal(dossier.status, 'completed');
    assert.equal(dossier.publication.status, 'published');
    assert.notEqual(dossier.publication.pageId, held.adminReview.card.pageId);
    assert.equal(provider.createCalls, 3);
    assert.equal((await send(approvalPath, approval, adminAuth)).status, 200);
    assert.equal(provider.createCalls, 3);
  } finally {
    child.kill('SIGTERM');
    const exit = await closed;
    fixture.closeAllConnections();
    fixture.close();
    assert.deepEqual(exit, [0, null], output());
  }

  const [trace] = requests.slice(requestStart);
  assert.equal(trace.path, '/api/public/otel/v1/traces');
  const span = JSON.parse(trace.body).resourceSpans.flatMap(resource =>
    resource.scopeSpans.flatMap(scope => scope.spans)).find(entry => entry.name === 'run-external-trial');
  const saved = output().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
    .find(entry => entry.event === 'screening.result_saved');
  assert.equal(saved.traceId, span.traceId);
  for (const value of [threadId, fileId, token, admin, 'fixture-openai', 'fixture-notion', 'Fixture-only message queue']) {
    assert.equal(trace.body.includes(value), false);
  }
});

test('recovers a timed-out graph while its worker database connection remains healthy', { timeout: 10000 }, async t => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  t.after(() => pool.end());
  await migrateScreeningJobs(pool);
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let resolveStall;
  const stalled = new Promise(resolve => { resolveStall = resolve; });
  t.after(() => resolveStall());
  let reads = 0;
  const runner = await openScreeningRunner(databaseUrl, {
    ...syntheticGraphDeps,
    async draftReview(...args) {
      entered();
      await stalled;
      return syntheticGraphDeps.draftReview(...args);
    },
    async extractFacts(...args) {
      reads++;
      return syntheticGraphDeps.extractFacts(...args);
    },
  });
  t.after(() => runner.close());
  const jobs = screeningJobs(pool);
  const ownerId = 'deadline-worker';
  const threadId = await jobs.accept(ownerId, {
    drive_file_id: 'deadline-test-document', role: 'backend_developer', idempotency_key: 'deadline',
  });
  const first = processNextScreening(pool, syntheticLog, makeGraphScreening(runner, 'v1', mapResult),
    work => work(), { ownerId, limit: 5, baseDelayMs: 1, runTimeoutMs: 400 });
  first.catch(() => {});
  await started;
  assert.equal(await first, true);
  assert.equal((await jobs.find(threadId)).execution_failed, false);

  const next = await openScreeningRunner(databaseUrl, {
    ...syntheticGraphDeps,
    async extractFacts(...args) {
      reads++;
      return syntheticGraphDeps.extractFacts(...args);
    },
  });
  t.after(() => next.close());
  const run = makeGraphScreening(next, 'v1', mapResult);
  assert.equal(await processNextScreening(pool, syntheticLog, run, work => work(),
    { ownerId, limit: 5, baseDelayMs: 1 }), true);
  assert.equal((await jobs.find(threadId)).completed_result?.finalDecision.code, 'advance_to_interview');
  assert.equal(reads, 1, 'The recovering worker continued from the checkpoint');
  const written = await checkpointRows(pool, threadId);
  resolveStall();
  await delay(100);
  assert.equal(await checkpointRows(pool, threadId), written, 'The old graph cannot write after the deadline');
});
