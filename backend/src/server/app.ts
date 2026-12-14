import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { runSyntheticScreening, type SyntheticJob } from '../adapters/fake-screening.js';
import { adminApprovalInput, verifiedAdminId, type HeldScreening } from '../contracts/index.js';
import type { CardPublisher } from '../contracts/index.js';
import { completedScreening, intakeRequest, type CompletedScreening } from '../contracts/index.js';
import { screeningJobs } from '../persistence/screening-jobs.js';
import { screeningApprovals, screeningDossier } from './approval-workflow.js';

type RunScreening = (job: SyntheticJob) => Promise<CompletedScreening | HeldScreening>;
type VerifyAdmin = (authorization: string | undefined) => Promise<string | undefined> | string | undefined;

interface AppOptions {
  pool: Pool;
  authenticate: (authorization: string | undefined) => string | undefined;
  runScreening?: RunScreening;
  cardPublisher?: CardPublisher;
  verifyAdmin?: VerifyAdmin;
  logger?: boolean;
  enqueueOnly?: boolean;
  allowedDriveFileId?: string;
}

type Jobs = ReturnType<typeof screeningJobs>;
type Approvals = ReturnType<typeof screeningApprovals>;
type ThreadParams = { Params: { thread_id: string } };

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Error && 'statusCode' in error && typeof error.statusCode === 'number' &&
        error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send(errorBody('invalid_request', 'The request body is invalid.'));
    }
    request.log.error('Unhandled screening API error');
    return reply.code(500).send(errorBody('internal_error', 'The request failed.'));
  });
}

/** Runs one accepted job in this process and stores its result or failure. */
async function runInProcess(
  log: FastifyBaseLogger, jobs: Jobs, approvals: Approvals, runScreening: RunScreening, job: SyntheticJob,
) {
  try {
    const result = await runScreening(job);
    if ('status' in result && result.status === 'needs_review') await approvals.recordHeld(job.threadId, result);
    else await jobs.complete(job.threadId, completedScreening.parse(result));
  } catch {
    log.error({ threadId: job.threadId }, 'Synthetic screening did not complete');
    await jobs.markExecutionFailed(job.threadId).catch(() => {
      log.error({ threadId: job.threadId }, 'Screening execution failure storage could not be confirmed');
    });
  }
}

function registerIntake(
  app: FastifyInstance,
  { authenticate, enqueueOnly, allowedDriveFileId, run }: {
    authenticate: AppOptions['authenticate'];
    enqueueOnly: boolean;
    allowedDriveFileId?: string;
    run: (log: FastifyBaseLogger, job: SyntheticJob) => Promise<void>;
  },
  jobs: Jobs,
) {
  const pending = new Set<Promise<void>>();
  app.addHook('onClose', async () => { await Promise.all(pending); });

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
    if (allowedDriveFileId && input.drive_file_id !== allowedDriveFileId) {
      return reply.code(403).send(errorBody('intake_forbidden', 'This Drive file is outside the test scope.'));
    }
    let threadId: string | null;
    try {
      threadId = await jobs.accept(owner, input, request.id);
    } catch {
      request.log.error('Screening intake did not confirm database storage');
      return reply.code(503).send(errorBody('intake_unavailable', 'The job was not confirmed as stored.'));
    }
    if (threadId === null) {
      return reply.code(409).send(errorBody('idempotency_conflict', '이미 사용한 요청 키입니다.'));
    }
    if (!enqueueOnly) {
      const task = run(request.log, { threadId, driveFileId: input.drive_file_id, role: input.role });
      pending.add(task);
      void task.then(() => pending.delete(task));
    }
    return reply.code(202).send({ thread_id: threadId });
  });
}

function registerDossier(app: FastifyInstance, authenticate: AppOptions['authenticate'], jobs: Jobs) {
  app.get<ThreadParams>('/v1/candidate/:thread_id/dossier', async (request, reply) => {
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
}

/** Returns the verified administrator ID, or undefined when the caller is not one. */
async function verifiedAdmin(verifyAdmin: VerifyAdmin, authorization: string) {
  try {
    const admin = verifiedAdminId.safeParse(await verifyAdmin(authorization));
    return admin.success ? admin.data : undefined;
  } catch {
    return undefined;
  }
}

const approvalRejections = {
  not_found: { status: 404, body: errorBody('dossier_not_found', 'The dossier was not found.') },
  conflict: { status: 409, body: errorBody('approval_conflict', '이 심사의 승인 요청과 일치하지 않습니다.') },
  invalid_evidence: { status: 400, body: errorBody('invalid_request', '심사에 기록되지 않은 근거입니다.') },
};

function registerApproval(
  app: FastifyInstance, verifyAdmin: VerifyAdmin | undefined, cardPublisher: CardPublisher | undefined,
  approvals: Approvals,
) {
  app.post<ThreadParams>('/v1/candidate/:thread_id/admin-approval', {
    // The JSON body can contain four long descriptions and many evidence IDs, including escaped characters.
    bodyLimit: 192 * 1024,
  }, async (request, reply) => {
    const forbidden = errorBody('approval_forbidden', '관리자 승인 권한을 확인할 수 없습니다.');
    const authorization = request.headers.authorization;
    if (!authorization || !verifyAdmin || !cardPublisher) return reply.code(403).send(forbidden);
    const admin = await verifiedAdmin(verifyAdmin, authorization);
    if (admin === undefined) return reply.code(403).send(forbidden);

    const input = adminApprovalInput.safeParse(request.body);
    if (!input.success) {
      return reply.code(400).send(errorBody('invalid_request', '관리자 승인 요청이 올바르지 않습니다.'));
    }
    try {
      const outcome = await approvals.approve(request.params.thread_id, input.data, admin);
      if (outcome.kind === 'accepted') return reply.send(outcome.dossier);
      const rejection = approvalRejections[outcome.kind];
      return reply.code(rejection.status).send(rejection.body);
    } catch {
      request.log.error('Administrator approval storage could not be confirmed');
      return reply.code(503).send(errorBody('approval_unavailable', '관리자 승인 저장을 확인하지 못했습니다.'));
    }
  });
}

export function buildApp({
  pool, authenticate, runScreening = runSyntheticScreening, cardPublisher, verifyAdmin, logger = false, enqueueOnly = false, allowedDriveFileId,
}: AppOptions) {
  const app = Fastify({ logger, bodyLimit: 4096, requestIdHeader: false, genReqId: () => randomUUID() });
  const jobs = screeningJobs(pool);
  const approvals = screeningApprovals(jobs, cardPublisher, kind => {
    app.log.warn({ kind }, 'Card response could not be confirmed');
  });

  registerErrorHandler(app);
  registerIntake(app, {
    authenticate,
    enqueueOnly,
    allowedDriveFileId,
    run: (log, job) => runInProcess(log, jobs, approvals, runScreening, job),
  }, jobs);
  registerDossier(app, authenticate, jobs);
  registerApproval(app, verifyAdmin, cardPublisher, approvals);
  return app;
}
