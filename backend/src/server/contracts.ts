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

const evidence = z.object({
  id: z.string(),
  kind: z.string(),
  statement: z.string(),
  source: z.object({
    documentId: z.string(),
    page: z.number().int().positive(),
  }),
});
const interviewQuestion = z.object({
  text: z.string(),
  evidenceIds: z.array(z.string()),
});
export const completedScreening = z.object({
  resumeFacts: z.array(evidence),
  isConsensus: z.literal(true),
  finalDecision: z.object({
    code: z.string(),
    version: z.string(),
    evidenceIds: z.array(z.string()),
  }),
  interviewQuestions: z.tuple([interviewQuestion, interviewQuestion, interviewQuestion]),
});
export type CompletedScreening = z.infer<typeof completedScreening>;

export function dossier(thread_id: string, result: CompletedScreening | null) {
  return {
    thread_id,
    status: result ? 'completed' : 'queued',
    resumeFacts: result?.resumeFacts ?? [],
    techReview: null,
    hrReview: null,
    peerRounds: [],
    conflictReasons: [],
    reconciliationAttempts: 0,
    isConsensus: result?.isConsensus ?? null,
    finalDecision: result?.finalDecision ?? null,
    interviewQuestions: result?.interviewQuestions ?? [],
    publication: { status: 'not_requested', key: null, pageId: null, url: null, error: null },
    error: null,
  };
}
