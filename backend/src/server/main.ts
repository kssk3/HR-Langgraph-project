import { timingSafeEqual } from 'node:crypto';
import { useCompensationMcp } from '../adapters/compensation-mcp.js';
import pg from 'pg';
import { z } from 'zod';
import { mapResult } from './graph-result.js';
import { makeGraphScreening } from '../adapters/graph-screening.js';
import { syntheticGraphDeps, syntheticPolicyVersion } from '../adapters/synthetic-graph-deps.js';
import { finishTracing, recordSyntheticScreening, startTracing } from '../graph/index.js';
import { migrateScreeningJobs } from '../persistence/screening-jobs.js';
import { openScreeningRunner } from '../persistence/screening-runner.js';
import { buildApp } from './app.js';
import { startScreeningWorker } from './screening-worker.js';

const configSchema = z.object({
  HR_SYNTHETIC_MODE: z.literal('1'),
  HR_SYNTHETIC_TOKEN: z.string().regex(/^[a-fA-F0-9]{32,}$/),
  HR_COMPENSATION_MCP_URL: z.preprocess(
    value => value === '' ? undefined : value,
    z.url().transform(url => new URL(url)).refine(url =>
      url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.pathname === '/mcp' &&
      !url.username && !url.password && !url.href.includes('?') && !url.href.includes('#'),
    ).optional(),
  ),
  PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  DATABASE_URL: z.url().transform(url => new URL(url)).refine(
    url => ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.hostname === '127.0.0.1' && /^\/[a-z][a-z0-9_]*_test$/.test(url.pathname) &&
      !url.search && !url.hash && Boolean(url.username),
    'Use a separate loopback PostgreSQL database whose name ends in _test.',
  ),
});

const tracingConfigSchema = z.object({
  LANGFUSE_PUBLIC_KEY: z.string().trim().min(1),
  LANGFUSE_SECRET_KEY: z.string().trim().min(1),
  LANGFUSE_BASE_URL: z.url().transform(value => new URL(value)).refine(
    url => (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1')) &&
      !url.username && !url.password && !url.href.includes('?') && !url.href.includes('#'),
    'Use an HTTPS Langfuse base URL or the numeric HTTP loopback address for a test collector.',
  ),
});

const config = configSchema.safeParse(process.env);
const tracingConfig = process.env.HR_LANGFUSE_TRACING === '1'
  ? tracingConfigSchema.safeParse(process.env)
  : undefined;
if (!config.success) {
  process.stderr.write('Set HR_SYNTHETIC_MODE=1, HR_SYNTHETIC_TOKEN to at least 32 hex digits, and DATABASE_URL to a loopback PostgreSQL _test database. PORT and any loopback HR_COMPENSATION_MCP_URL must be valid.\n');
  process.exitCode = 1;
} else if (tracingConfig && !tracingConfig.success) {
  process.stderr.write('Set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and a valid LANGFUSE_BASE_URL to enable Langfuse tracing.\n');
  process.exitCode = 1;
} else {
  await startServer(config.data, tracingConfig?.data);
}

async function startServer(
  { DATABASE_URL: database, HR_SYNTHETIC_TOKEN: token, PORT: port, HR_COMPENSATION_MCP_URL: compensationMcp }: z.infer<typeof configSchema>,
  tracing: z.infer<typeof tracingConfigSchema> | undefined,
) {
  const pool = new pg.Pool({
    host: database.hostname,
    port: Number(database.port || '5432'),
    user: decodeURIComponent(database.username),
    password: decodeURIComponent(database.password),
    database: database.pathname.slice(1),
    connectionTimeoutMillis: 2000,
    statement_timeout: 2000,
  });
  const expected = Buffer.from(`Bearer ${token}`);
  const app = buildApp({
    pool,
    logger: true,
    enqueueOnly: true,
    authenticate(authorization) {
      if (!authorization) return undefined;
      const supplied = Buffer.from(authorization);
      if (supplied.length === expected.length && timingSafeEqual(expected, supplied)) return 'local-synthetic';
      return undefined;
    },
  });
  pool.on('error', () => app.log.error('Idle database connection failed'));

  let closing = false;
  let closeRunner: (() => Promise<void>) | undefined;
  let stopWorker: (() => Promise<void>) | undefined;
  async function close() {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } finally {
      await stopWorker?.();
      const [poolResult, tracingResult, runnerResult] =
        await Promise.allSettled([pool.end(), finishTracing(), closeRunner?.()]);
      if (runnerResult.status === 'rejected') {
        app.log.error('Could not close graph checkpoint storage');
        process.exitCode = 1;
      }
      if (poolResult.status === 'rejected') {
        app.log.error('Could not close the database pool');
        process.exitCode = 1;
      }
      if (tracingResult.status === 'rejected') app.log.warn('Could not finish Langfuse tracing');
    }
  }
  try {
    if (tracing) {
      startTracing({
        publicKey: tracing.LANGFUSE_PUBLIC_KEY,
        secretKey: tracing.LANGFUSE_SECRET_KEY,
        baseUrl: tracing.LANGFUSE_BASE_URL.href.replace(/\/+$/, ''),
      });
    }
    await migrateScreeningJobs(pool);
    const deps = compensationMcp ? useCompensationMcp(compensationMcp, syntheticGraphDeps) : syntheticGraphDeps;
    const runner = await openScreeningRunner(database.href, deps, () =>
      app.log.warn({ event: 'screening.checkpoint_pool_disconnected' }));
    closeRunner = runner.close;
    const runScreening = makeGraphScreening(runner, syntheticPolicyVersion, mapResult);
    await app.listen({ host: '127.0.0.1', port });
    stopWorker = startScreeningWorker(pool, app.log, runScreening, tracing ? recordSyntheticScreening : undefined);
  } catch {
    app.log.error('Could not start the synthetic screening API');
    process.exitCode = 1;
    await close();
    return;
  }
  process.on('SIGTERM', () => { void close(); });
  process.on('SIGINT', () => { void close(); });
}
