import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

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
    timeout: 12000,
    killSignal: 'SIGKILL',
  });
  const closed = once(child, 'close');
  let output = '';
  child.stdout.setEncoding('utf8').on('data', part => { output += part; });
  child.stderr.setEncoding('utf8').on('data', part => { output += part; });
  return { child, closed, output: () => output };
}

async function waitFor(observe) {
  const deadline = performance.now() + 4000;
  while (performance.now() < deadline) {
    const value = await observe();
    if (value) return value;
    await delay(25);
  }
  assert.fail('Timed out waiting for the synthetic API');
}

async function completeScreening(tracing) {
  const port = await freePort();
  const { child, closed, output } = launch(port, tracing);
  const target = `http://127.0.0.1:${port}/v1/candidate`;
  const intake = {
    role: 'trace-private-role',
    drive_file_id: 'trace-private-document',
    idempotency_key: `trace-private-idempotency-${tracing}`,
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
  return [threadId, ...Object.values(intake)];
}

test('exports one safe synthetic screening span when the API opts in', async () => {
  const requestStart = requests.length;
  const privateFields = await completeScreening('1');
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
  await completeScreening('0');
  assert.equal(requests.length, requestStart);
});

test('rejects enabled tracing with incomplete settings before opening the API', async () => {
  const port = await freePort();
  const { closed, output } = launch(port, '1', { LANGFUSE_SECRET_KEY: '' });
  assert.deepEqual(await closed, [1, null]);
  assert.match(output(), /Langfuse tracing/);
  assert.doesNotMatch(output(), /Server listening/);
});
