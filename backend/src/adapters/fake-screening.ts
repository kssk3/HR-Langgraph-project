import type { CompletedScreening } from '../server/contracts.js';

export interface SyntheticJob {
  threadId: string;
  driveFileId: string;
  role: string;
}

export type SyntheticRunner = (job: SyntheticJob) => Promise<CompletedScreening>;

export async function runSyntheticScreening(job: SyntheticJob): Promise<CompletedScreening> {
  const evidenceIds = ['synthetic-task-api'];
  return {
    isConsensus: true,
    resumeFacts: [{
      id: 'synthetic-task-api',
      kind: 'document_claim',
      statement: 'The synthetic example describes task API retries.',
      source: { documentId: job.driveFileId, page: 1 },
    }],
    finalDecision: { code: 'advance_to_interview', version: 'synthetic-decision-v1', evidenceIds },
    interviewQuestions: [
      { text: 'Which task API did you implement?', evidenceIds },
      { text: 'How did you make retries safe?', evidenceIds },
      { text: 'How did you verify behavior after a failure?', evidenceIds },
    ],
  };
}
