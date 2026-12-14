import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import type { CardPublisher } from '../contracts/index.js';
import { screeningJobs } from '../persistence/screening-jobs.js';
import { screeningApprovals } from './approval-workflow.js';
import { pollInBackground } from './poll-in-background.js';

export function startCardDeliveryWorker(pool: Pool, log: FastifyBaseLogger, publisher: CardPublisher) {
  const jobs = screeningJobs(pool);
  const approvals = screeningApprovals(jobs, publisher, kind => {
    log.warn({ kind, event: 'screening.card_unconfirmed' });
  });
  return pollInBackground(async () => {
    const threadId = await jobs.reserveTrialDelivery();
    if (!threadId) return false;
    await approvals.deliverTrial(threadId);
    return true;
  }, () => log.warn({ event: 'screening.card_delivery_attempt_failed' }), 1000);
}
