import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const backend = fileURLToPath(new URL('../../', import.meta.url));
const canary = 'fixture-private-value';
const tokenSuffix = randomBytes(15).toString('hex');

function databaseUrl(address, username = canary) {
  const url = new URL(address);
  url.username = username;
  return url.href;
}

const fixture = {
  HR_SYNTHETIC_MODE: '1',
  HR_EXTERNAL_TRIAL: '1',
  HR_SYNTHETIC_TOKEN: `a0${tokenSuffix}`,
  DATABASE_URL: databaseUrl('postgresql://127.0.0.1:5432/screening_test'),
  HR_TRIAL_DRIVE_FILE_ID: `${canary}-drive`,
  HR_TRIAL_GOOGLE_CREDENTIALS_FILE: join(tmpdir(), `missing-${canary}-${randomUUID()}.json`),
  HR_TRIAL_OPENAI_MODEL: `${canary}-model`,
  OPENAI_API_KEY: `${canary}-model-token`,
  HR_TRIAL_NOTION_TOKEN: `${canary}-notion-token`,
  HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: 'abcdef12-1111-4111-8111-111111111111',
  HR_TRIAL_NOTION_FINAL_DATA_SOURCE: 'fedcba98-2222-4222-8222-222222222222',
  HR_TRIAL_ADMIN_TOKEN: `a1${tokenSuffix}`,
  LANGFUSE_PUBLIC_KEY: `${canary}-public`,
  LANGFUSE_SECRET_KEY: `${canary}-tracing-token`,
  LANGFUSE_BASE_URL: `https://${canary}.invalid`,
};

const blockIO = `
  import net from 'node:net';
  import dns from 'node:dns';
  import dgram from 'node:dgram';
  const deny = () => { process.stderr.write('Unexpected offline IO\\n'); process.exit(97); };
  net.Socket.prototype.connect = deny;
  net.Server.prototype.listen = deny;
  dns.lookup = dns.resolve = deny;
  dgram.createSocket = deny;
  globalThis.fetch = deny;
`;

function runGuarded(env) {
  return spawnSync(process.execPath, [
    '--permission',
    ...['dist', 'node_modules', 'package.json'].map(path => `--allow-fs-read=${join(backend, path)}`),
    '--import', `data:text/javascript,${encodeURIComponent(blockIO)}`,
    'dist/server/check-trial.js',
  ], { cwd: backend, env, encoding: 'utf8', timeout: 5000 });
}

function runNpm(env) {
  return spawnSync('npm', ['run', '--silent', 'check:trial'], {
    cwd: backend, encoding: 'utf8', timeout: 5000,
    env: {
      PATH: process.env.PATH,
      NPM_CONFIG_USERCONFIG: '/dev/null',
      NPM_CONFIG_GLOBALCONFIG: join(tmpdir(), `hr-preflight-${randomUUID()}.npmrc`),
      NPM_CONFIG_OFFLINE: 'true',
      NPM_CONFIG_LOGS_MAX: '0',
      ...env,
    },
  });
}

function completed(result, status) {
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, status, result.stderr);
}

function privateOutput(result) {
  for (const value of [
    canary, fixture.HR_SYNTHETIC_TOKEN, fixture.HR_TRIAL_ADMIN_TOKEN,
    fixture.HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE, fixture.HR_TRIAL_NOTION_FINAL_DATA_SOURCE,
    'UNRELATED_SHOULD_NOT_APPEAR', 'https://', 'postgresql://',
  ]) {
    assert.ok(!result.stdout.includes(value) && !result.stderr.includes(value), 'Unexpected detail in output');
  }
}

function succeeds(result) {
  completed(result, 0);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /configuration format only/i);
  assert.match(result.stdout, /live connectivity, credential file existence, and permissions were not checked/i);
  privateOutput(result);
}

function fails(env, fields) {
  const result = runGuarded(env);
  completed(result, 1);
  assert.equal(result.stdout, '');
  const [header, ...names] = result.stderr.trimEnd().split('\n');
  assert.equal(header, 'Invalid or missing trial settings:');
  assert.deepEqual(names.sort(), [...fields].sort());
  privateOutput(result);
}

test('npm check:trial accepts a nonexistent credential path and states the check limits', () => {
  succeeds(runNpm(fixture));
});

test('the compiled preflight succeeds with outbound IO and credential file reads blocked', () => {
  succeeds(runGuarded(fixture));
});

test('reports all missing required variables using only their names', () => {
  fails({ UNRELATED_SHOULD_NOT_APPEAR: canary }, Object.keys(fixture));
});

test('reports malformed settings together and accepts the corrected configuration on rerun', () => {
  const invalid = {
    ...fixture,
    HR_SYNTHETIC_MODE: `bad-${canary}`,
    DATABASE_URL: databaseUrl('postgresql://127.0.0.1/production'),
    HR_TRIAL_DRIVE_FILE_ID: `../${canary}`,
    HR_TRIAL_GOOGLE_CREDENTIALS_FILE: ' \t ',
    HR_TRIAL_OPENAI_MODEL: '\t',
    OPENAI_API_KEY: ' ',
    HR_TRIAL_NOTION_TOKEN: `malformed ${canary}`,
    HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE: `not-an-id-${canary}`,
    LANGFUSE_SECRET_KEY: '',
    LANGFUSE_BASE_URL: `http://${canary}.invalid`,
    UNRELATED_SHOULD_NOT_APPEAR: canary,
  };
  fails(invalid, [
    'HR_SYNTHETIC_MODE', 'DATABASE_URL', 'HR_TRIAL_DRIVE_FILE_ID',
    'HR_TRIAL_GOOGLE_CREDENTIALS_FILE', 'HR_TRIAL_OPENAI_MODEL', 'OPENAI_API_KEY',
    'HR_TRIAL_NOTION_TOKEN', 'HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE',
    'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL',
  ]);
  succeeds(runGuarded({ ...fixture, UNRELATED_SHOULD_NOT_APPEAR: canary }));
});

test('requires trial mode explicitly even when the trial fields are otherwise valid', () => {
  const { HR_EXTERNAL_TRIAL: _ignored, ...withoutMode } = fixture;
  fails(withoutMode, ['HR_EXTERNAL_TRIAL']);
  fails({ ...fixture, HR_EXTERNAL_TRIAL: '0' }, ['HR_EXTERNAL_TRIAL']);
});

test('reports both duplicate identities and normalized Notion ID collisions with other errors', () => {
  fails({
    ...fixture,
    HR_TRIAL_ADMIN_TOKEN: fixture.HR_SYNTHETIC_TOKEN,
    HR_TRIAL_NOTION_FINAL_DATA_SOURCE: fixture.HR_TRIAL_NOTION_APPROVAL_DATA_SOURCE.replaceAll('-', '').toUpperCase(),
    OPENAI_API_KEY: '',
  }, ['HR_TRIAL_ADMIN_TOKEN', 'HR_TRIAL_NOTION_FINAL_DATA_SOURCE', 'OPENAI_API_KEY']);
});

test('accepts startup boundaries for token and Drive lengths, local MCP, port and URL formats', () => {
  succeeds(runGuarded({
    ...fixture,
    PORT: '65535',
    HR_TRIAL_DRIVE_FILE_ID: '_'.repeat(128),
    HR_COMPENSATION_MCP_URL: 'http://127.0.0.1:3100/mcp',
    DATABASE_URL: databaseUrl('postgres://127.0.0.1/x_test', 'f%69xture%40local'),
    LANGFUSE_BASE_URL: 'http://127.0.0.1:3102/traces',
    HR_TRIAL_NOTION_FINAL_DATA_SOURCE: fixture.HR_TRIAL_NOTION_FINAL_DATA_SOURCE.replaceAll('-', '').toUpperCase(),
  }));
  succeeds(runGuarded({ ...fixture, PORT: '1', HR_TRIAL_DRIVE_FILE_ID: 'a', HR_COMPENSATION_MCP_URL: '' }));
});

test('rejects out of range values and unsafe local service configuration', () => {
  fails({
    ...fixture,
    PORT: '65536',
    HR_SYNTHETIC_TOKEN: 'a'.repeat(31),
    HR_TRIAL_ADMIN_TOKEN: 'z'.repeat(32),
    HR_TRIAL_DRIVE_FILE_ID: 'a'.repeat(129),
    HR_COMPENSATION_MCP_URL: `http://${canary}@127.0.0.1:3100/mcp`,
    DATABASE_URL: databaseUrl('postgresql://127.0.0.1/screening_test?sslmode=require'),
    LANGFUSE_BASE_URL: `https://user:${canary}@127.0.0.1`,
  }, [
    'PORT', 'HR_SYNTHETIC_TOKEN', 'HR_TRIAL_ADMIN_TOKEN', 'HR_TRIAL_DRIVE_FILE_ID',
    'HR_COMPENSATION_MCP_URL', 'DATABASE_URL', 'LANGFUSE_BASE_URL',
  ]);
  fails({ ...fixture, PORT: '0', DATABASE_URL: databaseUrl('postgresql://127.0.0.1/x_test', `${canary}%invalid`) },
    ['PORT', 'DATABASE_URL']);
  const malformedPasswordUrl = new URL(fixture.DATABASE_URL);
  malformedPasswordUrl.password = `${canary}%invalid`;
  fails({ ...fixture, DATABASE_URL: malformedPasswordUrl.href }, ['DATABASE_URL']);
  fails({ ...fixture, DATABASE_URL: databaseUrl('postgresql://database.invalid/x_test') },
    ['DATABASE_URL']);
});
