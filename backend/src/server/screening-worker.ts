import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { SyntheticJob } from '../adapters/fake-screening.js';
import { screeningJobs } from '../persistence/screening-jobs.js';
import { isCheckpointUnavailable, isClaimLost } from '../persistence/screening-runner.js';
import type { HeldScreening } from '../contracts/index.js';
import type { CompletedScreening } from '../contracts/index.js';
import { runAndSave } from './run-and-save.js';
import { pollInBackground } from './poll-in-background.js';

type Runner = (job: SyntheticJob, claimSignal?: AbortSignal) => Promise<CompletedScreening | HeldScreening>;
type Trace = (work: (traceId?: string) => Promise<void>) => Promise<void>;

type QueuedRow = {
  thread_id: string;
  drive_file_id: string;
  role: string;
  intake_request_id: string | null;
};

export type CheckpointRetry = { limit: number; baseDelayMs: number; runTimeoutMs?: number; ownerId?: string };
const defaultCheckpointRetry: CheckpointRetry = { limit: 5, baseDelayMs: 1000 };

export async function processNextScreening(
  pool: Pool,
  log: FastifyBaseLogger,
  runScreening: Runner,
  trace: Trace,
  checkpointRetry: CheckpointRetry = defaultCheckpointRetry,
) {
  const client = await pool.connect();
  let disconnect: Error | undefined;
  const claim = new AbortController();
  const onDisconnect = (error: Error) => {
    disconnect = error;
    // PostgreSQL has released the row lock, so stop this run before it writes again.
    claim.abort(error);
  };
  client.on('error', onDisconnect);
  const runTimeoutMs = checkpointRetry.runTimeoutMs ?? 90_000;
  const deadline = new Error('The screening attempt exceeded its deadline');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('idle_in_transaction_session_timeout', $1, true)",
      [`${runTimeoutMs + 30_000}ms`]);
    // The row stays locked until the result is committed. PostgreSQL releases it on disconnect.
    const result = await client.query<QueuedRow>(
      `SELECT thread_id, drive_file_id, role, intake_request_id
       FROM screening_jobs
       WHERE completed_result IS NULL AND held_result IS NULL AND NOT execution_failed
         AND (retry_after IS NULL OR retry_after <= now())
         AND ($1::text IS NULL OR owner_id = $1)
       ORDER BY thread_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [checkpointRetry.ownerId ?? null],
    );
    const row = result.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return false;
    }

    const { thread_id: threadId, drive_file_id: driveFileId, role } = row;
    const requestId = row.intake_request_id ?? threadId;
    const jobs = screeningJobs(client);
    let outcomeSaved = false;
    await trace(async traceId => {
      let runnerFailed = false;
      try {
        await runAndSave(log, { requestId, traceId }, async () => {
          try {
            timer = setTimeout(() => claim.abort(deadline), runTimeoutMs);
            const outcome = await runScreening({ threadId, driveFileId, role }, claim.signal);
            claim.signal.throwIfAborted();
            return outcome;
          } catch (error) {
            runnerFailed = true;
            throw error;
          } finally {
            clearTimeout(timer);
          }
        }, async outcome => {
          if ('status' in outcome) await jobs.hold(threadId, outcome);
          else await jobs.complete(threadId, outcome);
          await client.query('COMMIT');
        });
      } catch (error) {
        // A lost claim leaves the row to whichever worker holds it now.
        const timedOut = claim.signal.reason === deadline;
        if (!runnerFailed || disconnect || (isClaimLost(error) && !timedOut)) throw error;
        // A checkpoint storage outage is temporary: retry later, up to the limit.
        if ((timedOut || isCheckpointUnavailable(error)) &&
            await jobs.deferCheckpointRetry(threadId, checkpointRetry.limit, checkpointRetry.baseDelayMs)) {
          await client.query('COMMIT');
          outcomeSaved = true;
          log.warn({ requestId, traceId, event: timedOut
            ? 'screening.deadline_retry_scheduled' : 'screening.checkpoint_retry_scheduled' });
          throw error;
        }
        await jobs.markExecutionFailed(threadId, false);
        await client.query('COMMIT');
        // Keep the trace's status as a failure, even though the failed outcome is durable.
        outcomeSaved = true;
        log.info({ requestId, traceId, event: 'screening.failure_saved' });
        throw error;
      }
    }).catch(error => {
      // A committed failure or retry is handled. Other errors keep the row eligible for recovery.
      if (!outcomeSaved) throw error;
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
  ownerId?: string,
) {
  return pollInBackground(() => processNextScreening(pool, log, runScreening, trace, {
    ...defaultCheckpointRetry, ownerId,
  }), () => log.warn({ event: 'screening.worker_attempt_failed' }), 250);
}
