import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import type { Pool } from 'pg';
import type { CardPublisher } from '../adapters/card-publisher.js';
import { runSyntheticScreening, type SyntheticJob } from '../adapters/fake-screening.js';
import { screeningJobs } from '../persistence/screening-jobs.js';
import { adminApprovalInput, verifiedAdminId, type HeldScreening } from './approval-contracts.js';
import { screeningApprovals, screeningDossier } from './approval-workflow.js';
import { completedScreening, intakeRequest, type CompletedScreening } from './contracts.js';

interface AppOptions {
  pool: Pool;
  authenticate: (authorization: string | undefined) => string | undefined;
  runScreening?: (job: SyntheticJob) => Promise<CompletedScreening | HeldScreening>;
  cardPublisher?: CardPublisher;
  verifyAdmin?: (authorization: string | undefined) => Promise<string | undefined> | string | undefined;
  logger?: boolean;
  enqueueOnly?: boolean;
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export function buildApp({
  pool, authenticate, runScreening = runSyntheticScreening, cardPublisher, verifyAdmin, logger = false, enqueueOnly = false,
}: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 4096, requestIdHeader: false, genReqId: () => randomUUID() });
  const jobs = screeningJobs(pool);
  const approvals = screeningApprovals(jobs, cardPublisher, kind => {
    app.log.warn({ kind }, 'Card response could not be confirmed');
  });
  const pending = new Set<Promise<void>>();
  app.addHook('onClose', async () => { await Promise.all(pending); });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' &&
        error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send(errorBody('invalid_request', 'The request body is invalid.'));
    }
    request.log.error('Unhandled screening API error');
    return reply.code(500).send(errorBody('internal_error', 'The request failed.'));
  });

  app.post('/v1/candidate/screen', async (request, reply) => {
    const owner = authenticate(request.headers.authorization);
    if (!owner) return reply.code(403).send(errorBody('intake_forbidden', 'The request cannot be submitted.'));
    const validated = intakeRequest.safeParse(request.body);
    if (!validated.success) {
      const missingDriveId = validated.error.issues.some(issue => issue.path[0] === 'drive_file_id');
      return reply.code(400).send(errorBody('invalid_request',
        missingDriveId ? 'A Drive file ID is required.' : 'The screening input is invalid.'));
    }

    const input = validated.data;
    try {
      const threadId = await jobs.accept(owner, input, request.id);
      if (threadId === null) {
        return reply.code(409).send(errorBody('idempotency_conflict', '이미 사용한 요청 키입니다.'));
      }
      if (enqueueOnly) return reply.code(202).send({ thread_id: threadId });
      const task = Promise.resolve()
        .then(() => runScreening({ threadId, driveFileId: input.drive_file_id, role: input.role }))
        .then(result => 'status' in result && result.status === 'needs_review'
          ? approvals.recordHeld(threadId, result) : jobs.complete(threadId, completedScreening.parse(result)))
        .catch(() => {
          request.log.error({ threadId }, 'Synthetic screening did not complete');
          return jobs.markExecutionFailed(threadId).catch(() => {
            request.log.error({ threadId }, 'Screening execution failure storage could not be confirmed');
          });
        });
      pending.add(task);
      void task.then(() => pending.delete(task));
      return reply.code(202).send({ thread_id: threadId });
    } catch {
      request.log.error('Screening intake did not confirm database storage');
      return reply.code(503).send(errorBody('intake_unavailable', 'The job was not confirmed as stored.'));
    }
  });

  app.get<{ Params: { thread_id: string } }>('/v1/candidate/:thread_id/dossier', async (request, reply) => {
    const forbidden = errorBody('dossier_forbidden', '이 심사 결과를 조회할 권한이 없습니다.');
    const owner = authenticate(request.headers.authorization);
    if (!owner) return reply.code(403).send(forbidden);
    try {
      const job = await jobs.find(request.params.thread_id);
      if (!job) return reply.code(404).send(errorBody('dossier_not_found', 'The dossier was not found.'));
      if (job.owner_id !== owner) return reply.code(403).send(forbidden);
      return reply.send(screeningDossier(job));
    } catch {
      request.log.error('Screening dossier could not be read from the database');
      return reply.code(503).send(errorBody('dossier_unavailable', 'The dossier is temporarily unavailable.'));
    }
  });

  app.post<{ Params: { thread_id: string } }>('/v1/candidate/:thread_id/admin-approval', {
    // The JSON body can contain four long descriptions and many evidence IDs, including escaped characters.
    bodyLimit: 192 * 1024,
  }, async (request, reply) => {
    const forbidden = errorBody('approval_forbidden', '관리자 승인 권한을 확인할 수 없습니다.');
    const authorization = request.headers.authorization;
    if (!authorization || !verifyAdmin || !cardPublisher) return reply.code(403).send(forbidden);
    let identity: string | undefined;
    try {
      identity = await verifyAdmin(authorization);
    } catch {
      return reply.code(403).send(forbidden);
    }
    const admin = verifiedAdminId.safeParse(identity);
    if (!admin.success) return reply.code(403).send(forbidden);

    const input = adminApprovalInput.safeParse(request.body);
    if (!input.success) {
      return reply.code(400).send(errorBody('invalid_request', '관리자 승인 요청이 올바르지 않습니다.'));
    }
    try {
      const outcome = await approvals.approve(request.params.thread_id, input.data, admin.data);
      switch (outcome.kind) {
        case 'not_found':
          return reply.code(404).send(errorBody('dossier_not_found', 'The dossier was not found.'));
        case 'conflict':
          return reply.code(409).send(errorBody('approval_conflict', '이 심사의 승인 요청과 일치하지 않습니다.'));
        case 'invalid_evidence':
          return reply.code(400).send(errorBody('invalid_request', '심사에 기록되지 않은 근거입니다.'));
        case 'accepted':
          return reply.send(outcome.dossier);
      }
    } catch {
      request.log.error('Administrator approval storage could not be confirmed');
      return reply.code(503).send(errorBody('approval_unavailable', '관리자 승인 저장을 확인하지 못했습니다.'));
    }
  });

  return app;
}
