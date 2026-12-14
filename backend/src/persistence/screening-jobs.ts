import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { CardKind, CardRef } from '../contracts/index.js';
import {
  cardReference, heldScreening, recordedApproval, trialOwner, type HeldScreening, type RecordedApproval,
} from '../contracts/index.js';
import { completedScreening, type CompletedScreening, type IntakeRequest } from '../contracts/index.js';

const savedDossier = z.object({
  thread_id: z.uuid(),
  owner_id: z.string(),
  completed_result: completedScreening.nullable(),
  execution_failed: z.boolean(),
  held_result: heldScreening.nullable(),
  approval_card: cardReference.nullable(),
  approval_card_claimed: z.boolean(),
  approval_card_payload_invalid: z.boolean(),
  approval: recordedApproval.nullable(),
  final_card: cardReference.nullable(),
  final_card_claimed: z.boolean(),
  final_card_payload_invalid: z.boolean(),
});
export type SavedDossier = z.infer<typeof savedDossier>;

const cardDeliveryColumns = {
  approval: {
    page: 'approval_card', claimed: 'approval_card_claimed', claimedAt: 'approval_card_claimed_at',
    invalid: 'approval_card_payload_invalid', eligible: 'held_result IS NOT NULL',
  },
  final: {
    page: 'final_card', claimed: 'final_card_claimed', claimedAt: 'final_card_claimed_at',
    invalid: 'final_card_payload_invalid', eligible: `(approval IS NOT NULL OR (completed_result IS NOT NULL AND owner_id = '${trialOwner}'))`,
  },
};

export async function migrateScreeningJobs(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(40931, 1)');
    for (const name of ['001_screening_jobs.sql', '002_screening_approval.sql',
      '003_screening_execution_failure.sql', '004_screening_request_id.sql',
      '005_screening_checkpoint_retry.sql', '006_screening_delivery_retry.sql', '007_trial_card_claim_age.sql']) {
      const migration = new URL(`../../migrations/${name}`, import.meta.url);
      await client.query(await readFile(migration, 'utf8'));
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function screeningJobs(pool: Pick<Pool, 'query'>) {
  return {
    async accept(owner: string, input: IntakeRequest, requestId?: string) {
      const threadId = randomUUID();
      const inserted = await pool.query(
        `INSERT INTO screening_jobs (thread_id, owner_id, idempotency_key, drive_file_id, role, intake_request_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (owner_id, idempotency_key) DO NOTHING
         RETURNING thread_id`,
        [threadId, owner, input.idempotency_key, input.drive_file_id, input.role, requestId ?? null],
      );
      return inserted.rowCount === 1 ? threadId : null;
    },

    async complete(threadId: string, result: CompletedScreening) {
      await pool.query(
        `UPDATE screening_jobs SET completed_result = $2
         WHERE thread_id = $1 AND completed_result IS NULL AND held_result IS NULL AND NOT execution_failed`,
        [threadId, JSON.stringify(result)],
      );
    },

    async hold(threadId: string, result: HeldScreening) {
      await pool.query(
        `UPDATE screening_jobs SET held_result = $2
         WHERE thread_id = $1 AND completed_result IS NULL AND held_result IS NULL AND NOT execution_failed`,
        [threadId, JSON.stringify(result)],
      );
    },

    async markExecutionFailed(threadId: string, retry = true) {
      const saveFailure = () => pool.query(
        `UPDATE screening_jobs SET execution_failed = true
         WHERE thread_id = $1 AND completed_result IS NULL AND held_result IS NULL AND NOT execution_failed`,
        [threadId],
      );

      // Transaction callers retry the entire transaction after a rejected write.
      for (const retryDelayMs of retry ? [50, 100] : []) {
        try {
          await saveFailure();
          return;
        } catch {
          await delay(retryDelayMs);
        }
      }
      await saveFailure();
    },

    /**
     * Pushes the job back after a checkpoint storage error. Returns false once
     * `limit` attempts have failed, so the caller can record a final failure.
     */
    async deferCheckpointRetry(threadId: string, limit: number, baseDelayMs: number) {
      const result = await pool.query(
        `UPDATE screening_jobs
         SET checkpoint_failures = checkpoint_failures + 1,
             retry_after = now() + LEAST(300000, $3::double precision * power(2, checkpoint_failures))
               * interval '1 millisecond'
         WHERE thread_id = $1 AND completed_result IS NULL AND held_result IS NULL
           AND NOT execution_failed AND checkpoint_failures + 1 < $2`,
        [threadId, limit, baseDelayMs],
      );
      return result.rowCount === 1;
    },

    async approve(threadId: string, approval: RecordedApproval) {
      try {
        const result = await pool.query(
          `UPDATE screening_jobs SET approval = $2::jsonb
           WHERE thread_id = $1 AND held_result IS NOT NULL AND approval_card IS NOT NULL
             AND (approval IS NULL OR approval = $2::jsonb)`,
          [threadId, JSON.stringify(approval)],
        );
        return result.rowCount === 1;
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === '23505' &&
            'constraint' in error && error.constraint === 'screening_jobs_unique_approval_event') return false;
        throw error;
      }
    },

    async claimCard(threadId: string, kind: CardKind) {
      const { page, claimed, claimedAt, invalid, eligible } = cardDeliveryColumns[kind];
      const result = await pool.query(
        `UPDATE screening_jobs SET ${claimed} = true, ${claimedAt} = clock_timestamp(), ${invalid} = false
         WHERE thread_id = $1 AND ${eligible} AND NOT ${claimed} AND ${page} IS NULL`,
        [threadId],
      );
      return result.rowCount === 1;
    },

    async recordInvalidCardPayload(threadId: string, kind: CardKind) {
      const { page, claimed, invalid, eligible } = cardDeliveryColumns[kind];
      await pool.query(
        `UPDATE screening_jobs SET ${invalid} = true
         WHERE thread_id = $1 AND ${eligible} AND NOT ${claimed} AND ${page} IS NULL`,
        [threadId],
      );
    },

    async confirmCard(threadId: string, kind: CardKind, card: CardRef) {
      const { page, invalid, eligible } = cardDeliveryColumns[kind];
      await pool.query(
        `UPDATE screening_jobs SET ${page} = $2, ${invalid} = false
         WHERE thread_id = $1 AND ${eligible} AND ${page} IS NULL`,
        [threadId, JSON.stringify(card)],
      );
    },

    async reserveTrialDelivery() {
      const result = await pool.query<{ thread_id: string }>(
        `UPDATE screening_jobs SET delivery_after = now() + interval '5 seconds'
         WHERE thread_id = (
           SELECT thread_id FROM screening_jobs
           WHERE owner_id = $1 AND (delivery_after IS NULL OR delivery_after <= now())
             AND ((held_result IS NOT NULL AND approval_card IS NULL AND NOT approval_card_payload_invalid)
               OR ((approval IS NOT NULL OR completed_result IS NOT NULL)
                 AND final_card IS NULL AND NOT final_card_payload_invalid))
           ORDER BY delivery_after NULLS FIRST, thread_id
           LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         RETURNING thread_id`,
        [trialOwner],
      );
      return result.rows[0]?.thread_id;
    },

    async find(threadId: string) {
      if (!z.uuid().safeParse(threadId).success) return undefined;
      const found = await pool.query(
        `SELECT thread_id, owner_id, completed_result, held_result, execution_failed,
                approval_card, approval_card_claimed, approval_card_payload_invalid,
                approval, final_card, final_card_claimed, final_card_payload_invalid
         FROM screening_jobs WHERE thread_id = $1`,
        [threadId],
      );
      return found.rows.length === 0 ? undefined : savedDossier.parse(found.rows[0]);
    },
  };
}
