import { bearerIdentity } from './bearer.js';
import type { openTrialConfig } from './trial-config.js';
import { trialOwner } from '../contracts/index.js';
import { startCardDeliveryWorker } from './card-delivery-worker.js';
import { useCompensationMcp } from '../adapters/compensation-mcp.js';
import pg from 'pg';
import type { z } from 'zod';
import { configSchema, tracingConfigSchema } from './config.js';
import { mapResult } from './graph-result.js';
import { makeGraphScreening } from '../adapters/graph-screening.js';
import { syntheticGraphDeps, syntheticPolicyVersion } from '../adapters/synthetic-graph-deps.js';
import { finishTracing, recordServerScreening, startTracing } from '../graph/index.js';
import { migrateScreeningJobs } from '../persistence/screening-jobs.js';
import { openScreeningRunner } from '../persistence/screening-runner.js';
import { buildApp } from './app.js';
import { startScreeningWorker } from './screening-worker.js';

const config = configSchema.safeParse(process.env);
const trialMode = config.success && config.data.HR_EXTERNAL_TRIAL === '1';
const tracingConfig = (trialMode || process.env.HR_LANGFUSE_TRACING === '1')
  ? tracingConfigSchema.safeParse(process.env)
  : undefined;
if (!config.success) {
  process.stderr.write('Set HR_SYNTHETIC_MODE=1, HR_SYNTHETIC_TOKEN to at least 32 hex digits, and DATABASE_URL to a loopback PostgreSQL _test database. PORT and any loopback HR_COMPENSATION_MCP_URL must be valid.\n');
  process.exitCode = 1;
} else if (tracingConfig && !tracingConfig.success) {
  process.stderr.write('Set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and a valid LANGFUSE_BASE_URL to enable Langfuse tracing.\n');
  process.exitCode = 1;
} else {
  try {
    const trial = trialMode
      ? await (await import('./trial-config.js')).openTrialConfig(process.env)
      : undefined;
    await startServer(config.data, tracingConfig?.data, trial);
  } catch {
    process.stderr.write('External trial setup failed. Check the required test-only settings.\n');
    process.exitCode = 1;
  }
}

async function startServer(
  { DATABASE_URL: database, HR_SYNTHETIC_TOKEN: token, PORT: port, HR_COMPENSATION_MCP_URL: compensationMcp }: z.infer<typeof configSchema>,
  tracing: z.infer<typeof tracingConfigSchema> | undefined,
  trial: Awaited<ReturnType<typeof openTrialConfig>> | undefined,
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
  const ownerId = trial ? trialOwner : "local-synthetic";
  const mode = trial ? "external-trial" : "synthetic";
  const app = buildApp({
    pool,
    logger: true,
    enqueueOnly: true,
    authenticate: bearerIdentity(token, ownerId),
    cardPublisher: trial?.publisher,
    verifyAdmin: trial?.verifyAdmin,
    allowedDriveFileId: trial?.driveFileId,
  });
  pool.on('error', () => app.log.error('Idle database connection failed'));

  let closing = false;
  let closeRunner: (() => Promise<void>) | undefined;
  let stopWorker: (() => Promise<void>) | undefined;
  let stopDelivery: (() => Promise<void>) | undefined;
  async function close() {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } finally {
      await Promise.all([stopWorker?.(), stopDelivery?.()]);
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
      }, mode);
    }
    await migrateScreeningJobs(pool);
    const baseDeps = trial?.deps ?? syntheticGraphDeps;
    const deps = compensationMcp ? useCompensationMcp(compensationMcp, baseDeps) : baseDeps;
    const runner = await openScreeningRunner(database.href, deps, () =>
      app.log.warn({ event: 'screening.checkpoint_pool_disconnected' }));
    closeRunner = runner.close;
    const runScreening = makeGraphScreening(runner, syntheticPolicyVersion, mapResult);
    await app.listen({ host: '127.0.0.1', port });
    stopWorker = startScreeningWorker(pool, app.log, runScreening,
      tracing ? work => recordServerScreening(work, mode) : undefined, ownerId);
    if (trial) stopDelivery = startCardDeliveryWorker(pool, app.log, trial.publisher);
  } catch {
    app.log.error('Could not start the synthetic screening API');
    process.exitCode = 1;
    await close();
    return;
  }
  process.on('SIGTERM', () => { void close(); });
  process.on('SIGINT', () => { void close(); });
}
