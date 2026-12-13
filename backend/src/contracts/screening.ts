import { z } from 'zod';

export const intakeText = z.string().trim().min(1)
  .refine(value => !value.includes('\0'), 'NUL characters are not allowed.')
  .refine(value => !/[\uD800-\uDFFF]/u.test(value), 'Unpaired Unicode surrogates are not allowed.');

export const intakeRequest = z.strictObject({
  drive_file_id: intakeText.max(256),
  role: intakeText.max(128),
  idempotency_key: intakeText.max(256),
});
export type IntakeRequest = z.infer<typeof intakeRequest>;

const evidenceSource = z.union([
  z.strictObject({ documentId: z.string(), page: z.number().int().positive(), section: z.string().optional() }),
  z.strictObject({ documentId: z.string(), section: z.string() }),
  z.strictObject({ ruleId: z.string(), policyVersion: z.string(), section: z.string().optional() }),
]);
const evidence = z.object({
  id: z.string(),
  kind: z.string(),
  statement: z.string(),
  source: evidenceSource,
  sources: z.array(evidenceSource).optional(),
});
const evidenceIds = z.array(z.string());
const interviewQuestion = z.object({ text: z.string(), evidenceIds });
const review = z.object({ recommendation: z.string(), reason: z.string(), evidenceIds });
const roundReview = review.extend({ change: z.string() });
const completedOutcome = z.object({
  resumeFacts: z.array(evidence),
  isConsensus: z.literal(true),
  finalDecision: z.object({ code: z.string(), version: z.string(), evidenceIds }),
  interviewQuestions: z.tuple([interviewQuestion, interviewQuestion, interviewQuestion]),
});
const recordedReviewHistory = {
  techReview: review.nullable(),
  hrReview: review.nullable(),
  peerRounds: z.array(z.object({
    roundId: z.string(),
    conflictId: z.string().nullable(),
    techReview: roundReview,
    hrReview: roundReview,
  })),
  conflictReasons: z.array(z.object({
    id: z.string(),
    reason: z.string(),
    resolved: z.boolean(),
    evidenceIds,
    resolution: z.string().optional(),
  })),
  reconciliationAttempts: z.number().int().min(0).max(2),
};

// Prevent invalid or partial history from falling through to the legacy format.
const noHistory = z.never().optional();
export const completedScreening = z.union([
  completedOutcome.extend(recordedReviewHistory),
  completedOutcome.extend({
    techReview: noHistory,
    hrReview: noHistory,
    peerRounds: noHistory,
    conflictReasons: noHistory,
    reconciliationAttempts: noHistory,
  }),
]);
export type CompletedScreening = z.infer<typeof completedScreening>;

export function dossier(thread_id: string, result: CompletedScreening | null, executionFailed: boolean) {
  const failed = result === null && executionFailed;
  return {
    thread_id,
    status: result ? 'completed' : failed ? 'failed' : 'queued',
    resumeFacts: result?.resumeFacts ?? [],
    techReview: result?.techReview ?? null,
    hrReview: result?.hrReview ?? null,
    peerRounds: result?.peerRounds ?? [],
    conflictReasons: result?.conflictReasons ?? [],
    reconciliationAttempts: result?.reconciliationAttempts ?? 0,
    isConsensus: result?.isConsensus ?? null,
    finalDecision: result?.finalDecision ?? null,
    interviewQuestions: result?.interviewQuestions ?? [],
    publication: { status: 'not_requested', key: null, pageId: null, url: null, error: null },
    error: failed ? { code: 'graph_execution_failed', message: 'Synthetic graph execution failed.' } : null,
  };
}
