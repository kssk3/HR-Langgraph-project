import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { SyntheticJob } from '../adapters/fake-screening.js';
import { screeningJobs } from '../persistence/screening-jobs.js';
import type { HeldScreening } from './approval-contracts.js';
import type { CompletedScreening } from './contracts.js';
import { runAndSave } from './run-and-save.js';

type Runner = (job: SyntheticJob) => Promise<CompletedScreening | HeldScreening>;
type Trace = (work: (traceId?: string) => Promise<void>) => Promise<void>;

type QueuedRow = {
  thread_id: string;
  drive_file_id: string;
  role: string;
  intake_request_id: string | null;
};

export async function processNextScreening(
  pool: Pool,
  log: FastifyBaseLogger,
  runScreening: Runner,
  trace: Trace,
) {
  const client = await pool.connect();
  let disconnect: Error | undefined;
  const onDisconnect = (error: Error) => { disconnect = error; };
  client.on('error', onDisconnect);
  try {
    await client.query('BEGIN');
    // The row stays locked until the result is committed. PostgreSQL releases it on disconnect.
    const result = await client.query<QueuedRow>(
      `SELECT thread_id, drive_file_id, role, intake_request_id
       FROM screening_jobs
       WHERE completed_result IS NULL AND held_result IS NULL AND NOT execution_failed
       ORDER BY thread_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
    );
    const row = result.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return false;
    }

    const { thread_id: threadId, drive_file_id: driveFileId, role } = row;
    const requestId = row.intake_request_id ?? threadId;
    const jobs = screeningJobs(client);
    let failureSaved = false;
    await trace(async traceId => {
      let runnerFailed = false;
      try {
        await runAndSave(log, { requestId, traceId }, async () => {
          try {
            return await runScreening({ threadId, driveFileId, role });
          } catch (error) {
            runnerFailed = true;
            throw error;
          }
        }, async outcome => {
          if ('status' in outcome) await jobs.hold(threadId, outcome);
          else await jobs.complete(threadId, outcome);
          await client.query('COMMIT');
        });
      } catch (error) {
        if (!runnerFailed) throw error;
        await jobs.markExecutionFailed(threadId, false);
        await client.query('COMMIT');
        // Keep the trace's status as a failure, even though the failed outcome is durable.
        failureSaved = true;
        log.info({ requestId, traceId, event: 'screening.failure_saved' });
        throw error;
      }
    }).catch(error => {
      // A committed runner failure is terminal. Other errors keep the row eligible for recovery.
      if (!failureSaved) throw error;
    });
    return true;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.removeListener('error', onDisconnect);
    client.release(disconnect);
  }
}

export function startScreeningWorker(
  pool: Pool,
  log: FastifyBaseLogger,
  runScreening: Runner,
  trace: Trace = work => work(),
) {
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = Promise.resolve();

  function poll() {
    if (stopping) return;
    pending = processNextScreening(pool, log, runScreening, trace)
      .catch(() => {
        log.warn({ event: 'screening.worker_attempt_failed' });
        return false;
      }).then(processed => {
        if (!stopping) timer = setTimeout(poll, processed ? 0 : 250);
      });
  }

  poll();
  return async () => {
    stopping = true;
    clearTimeout(timer);
    await pending;
  };
}
