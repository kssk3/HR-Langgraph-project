import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createCompensationServer } from '../dist/server.js';

const toolName = 'check_compensation_band';
const request = {
  role: 'backend_developer',
  level: 'mid',
  currency: 'KRW',
  period: 'annual',
};
const v1 = {
  band: { min: 50_000_000, max: 60_000_000 },
  ruleId: 'synthetic-backend-mid-band-v1',
  policyVersion: 'v1',
};
const v2 = {
  band: { min: 50_000_000, max: 65_000_000 },
  ruleId: 'synthetic-backend-mid-band-v2',
  policyVersion: 'v2',
};
const server = createCompensationServer();
const client = new Client({ name: 'compensation-contract-test', version: '0.1.0' });

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
  await client.connect(transport, { timeout: 5000 });
});

after(async () => {
  try {
    await client.close();
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => (error ? reject(error) : resolve()));
    });
  }
});

async function call(arguments_) {
  const result = await client.callTool({ name: toolName, arguments: arguments_ }, undefined, { timeout: 5000 });
  assert.equal(result.isError ?? false, false);
  return result.structuredContent;
}

test('lists the compensation tool with the supported arguments', async () => {
  const { tools } = await client.listTools(undefined, { timeout: 5000 });
  assert.equal(tools.length, 1);
  const tool = tools.find(({ name }) => name === toolName);
  assert.ok(tool, 'check_compensation_band must be listed');
  assert.deepEqual(new Set(Object.keys(tool.inputSchema.properties)), new Set([
    'role', 'level', 'verifiedYears', 'currency', 'period', 'amount', 'policyVersion',
  ]));
  assert.deepEqual(new Set(tool.inputSchema.required), new Set(['role', 'currency', 'period']));
  assert.deepEqual(new Set(tool.inputSchema.oneOf.map(({ required }) => required.join())),
    new Set(['level', 'verifiedYears']));
});

test('includes the exact policy boundaries', async () => {
  for (const amount of [v1.band.min, v1.band.max]) {
    assert.deepEqual(await call({ ...request, amount, policyVersion: 'v1' }),
      { result: 'within_band', ...v1 });
  }
});

test('keeps a pinned rule when the current version changes the outcome', async () => {
  const amount = 62_000_000;
  assert.deepEqual(await call({ ...request, amount, policyVersion: 'v1' }),
    { result: 'above_band', ...v1 });
  assert.deepEqual(await call({ ...request, amount }),
    { result: 'within_band', ...v2 });
});

test('reports a below-band amount', async () => {
  assert.deepEqual(await call({ ...request, amount: 49_000_000, policyVersion: 'v1' }),
    { result: 'below_band', ...v1 });
});

test('reports a missing amount with the matched policy', async () => {
  assert.deepEqual(await call({ ...request, policyVersion: 'v1' }),
    { result: 'unknown', ...v1, reason: 'amount_missing' });
});

test('reports an unavailable version without selecting any other policy', async () => {
  assert.deepEqual(await call({ ...request, amount: 62_000_000, policyVersion: 'synthetic-missing-version' }),
    { result: 'unknown', reason: 'policy_unavailable' });
});

test('accepts verified years without inventing a level mapping', async () => {
  const { level, ...withoutLevel } = request;
  assert.deepEqual(await call({ ...withoutLevel, verifiedYears: 4, amount: 62_000_000 }),
    { result: 'unknown', reason: 'level_unresolved' });
});

test('reports no policy for a unit without a configured band', async () => {
  assert.deepEqual(await call({ ...request, period: 'monthly', amount: 5_000_000 }),
    { result: 'unknown', reason: 'policy_unavailable' });
  assert.deepEqual(await call({ ...request, currency: 'USD', amount: 50_000 }),
    { result: 'unknown', reason: 'policy_unavailable' });
});

test('rejects a malformed amount before running the business rule', async () => {
  const result = await client.callTool({
    name: toolName, arguments: { ...request, amount: '62000000' },
  }, undefined, { timeout: 5000 });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent, undefined);
});

const fixturePath = process.env.MCP_CONTRACT_FIXTURE;
if (fixturePath) {
  const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
  assert.equal(fixture.fixtureStatus, 'provisional_example');
  assert.equal(fixture.synthetic, true);
  assert.equal(fixture.tool, toolName);
  assert.equal(Object.keys(fixture.examples).length, 6);

  for (const [name, { input, output }] of Object.entries(fixture.examples)) {
    test(`matches the shared synthetic example: ${name}`, async () => {
      assert.deepEqual(await call(input), output);
    });
  }
}
