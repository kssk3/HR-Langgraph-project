import { z } from 'zod';
import { intakeText } from './screening.js';

const identifier = intakeText.max(256);
const description = intakeText.max(1500);
const evidenceIds = z.array(identifier).min(1).max(20);
const interviewQuestion = z.object({ text: description, evidenceIds });
const review = z.object({
  recommendation: identifier,
  reason: description,
  evidenceIds,
});
const roundReview = review.extend({ change: identifier });
const conflictReason = z.object({
  id: identifier,
  reason: description,
  resolved: z.boolean(),
  evidenceIds,
  resolution: description.optional(),
});
const factSource = z.record(identifier, z.union([description, z.number(), z.null(), z.boolean()]));
const resumeFact = z.object({
  id: identifier,
  kind: identifier,
  statement: description,
  source: factSource,
  sources: z.array(factSource).optional(),
});

const adminReviewRequest = z.object({
  conflictId: identifier,
  reason: description,
  checks: z.array(z.object({
    id: identifier,
    question: description,
    evidenceIds,
  })).min(1).max(20),
  evidenceIds,
});

export const heldScreening = z.object({
  status: z.literal('needs_review'),
  state: z.object({
    resumeFacts: z.array(resumeFact).min(1).max(100),
    techReview: review.nullable(),
    hrReview: review.nullable(),
    peerRounds: z.array(z.object({
      roundId: identifier,
      conflictId: identifier.nullable(),
      techReview: roundReview,
      hrReview: roundReview,
    })),
    conflictReasons: z.array(conflictReason),
    reconciliationAttempts: z.literal(2),
    isConsensus: z.literal(false),
    finalDecision: z.null(),
    interviewQuestions: z.array(interviewQuestion).max(3),
  }),
  adminReviewRequest,
}).refine(({ state, adminReviewRequest: request }) =>
  state.conflictReasons.some(conflict => conflict.id === request.conflictId && !conflict.resolved) &&
  referencesKnownFacts(state.resumeFacts, [...request.evidenceIds, ...request.checks.flatMap(check => check.evidenceIds)]),
  'The administrator request must reference an unresolved conflict and known evidence.');
export type HeldScreening = z.infer<typeof heldScreening>;

export function referencesKnownFacts(facts: readonly { id: string }[], references: readonly string[]) {
  const knownIds = new Set(facts.map(fact => fact.id));
  return references.every(id => knownIds.has(id));
}

const adminDecision = z.strictObject({
  code: identifier,
  version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
  reason: description,
  evidenceIds,
});
const approvalFields = {
  eventId: identifier,
  finalDecision: adminDecision,
  interviewQuestions: z.tuple([interviewQuestion, interviewQuestion, interviewQuestion]).optional(),
};
export const adminApprovalInput = z.strictObject({
  ...approvalFields,
  action: z.literal('approve'),
  requestKey: identifier,
});
export type AdminApprovalInput = z.infer<typeof adminApprovalInput>;

export const verifiedAdminId = z.string().refine(value => {
  const checked = identifier.safeParse(value);
  return checked.success && checked.data === value;
});
export const recordedApproval = z.object({ ...approvalFields, verifiedAdminId });
export type RecordedApproval = z.infer<typeof recordedApproval>;

export const cardReference = z.object({
  pageId: identifier,
  url: z.url({ protocol: /^https$/ }),
});
