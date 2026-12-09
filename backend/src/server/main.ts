import { timingSafeEqual } from 'node:crypto';
import pg from 'pg';
import { z } from 'zod';
import { migrateScreeningJobs } from '../persistence/screening-jobs.js';
import { buildApp } from './app.js';

const configSchema = z.object({
  HR_SYNTHETIC_MODE: z.literal('1'),
  HR_SYNTHETIC_TOKEN: z.string().regex(/^[a-fA-F0-9]{32,}$/),
  PORT: z.coerce.number().int().min(1).max(65535).default(3101),
  DATABASE_URL: z.url().transform(url => new URL(url)).refine(
    url => ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.hostname === '127.0.0.1' && /^\/[a-z][a-z0-9_]*_test$/.test(url.pathname) &&
      !url.search && !url.hash && Boolean(url.username),
    'Use a separate loopback PostgreSQL database whose name ends in _test.',
  ),
});

const config = configSchema.safeParse(process.env);
if (!config.success) {
  process.stderr.write('Set HR_SYNTHETIC_MODE=1, HR_SYNTHETIC_TOKEN to at least 32 hex digits, and DATABASE_URL to a loopback PostgreSQL _test database. PORT must be valid.\n');
  process.exitCode = 1;
} else {
  const { DATABASE_URL: database, HR_SYNTHETIC_TOKEN: token, PORT: port } = config.data;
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
    authenticate(authorization) {
      if (!authorization) return undefined;
      const supplied = Buffer.from(authorization);
      if (supplied.length === expected.length && timingSafeEqual(expected, supplied)) return 'local-synthetic';
      return undefined;
    },
  });
  pool.on('error', () => app.log.error('Idle database connection failed'));
  try {
    await migrateScreeningJobs(pool);
    await app.listen({ host: '127.0.0.1', port });
  } catch {
    app.log.error('Could not start the synthetic screening API');
    await pool.end();
    process.exitCode = 1;
  }
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } finally {
      await pool.end();
    }
  }
  process.on('SIGTERM', () => { void close(); });
  process.on('SIGINT', () => { void close(); });
}
