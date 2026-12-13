import type { Deps } from '../graph/deps.js';

export const syntheticPolicyVersion = 'v1';

export const syntheticGraphDeps: Deps = {
  async extractFacts(fileId) {
    return [
      {
        id: 'synthetic-task-api', kind: 'claim', text: 'Implemented task API retries.',
        sources: [{ docId: fileId, page: 1, quote: 'Task API retries' }],
      },
      {
        id: 'synthetic-request-key', kind: 'claim', text: 'Used a request key to prevent duplicate tasks.',
        sources: [{ docId: fileId, page: 1, quote: 'Unique request key' }],
      },
      {
        id: 'synthetic-recovery', kind: 'claim', text: 'Tested task recovery after a process exit.',
        sources: [{ docId: fileId, page: 2, quote: 'Process exit recovery' }],
      },
      {
        id: 'f-pay', kind: 'claim', text: 'Synthetic expected yearly pay is 55,000,000 KRW.',
        sources: [{ docId: fileId, page: 2, quote: '55,000,000 KRW' }],
      },
    ];
  },
  async pinPrompts() { return { tech: 1, hr: 1 }; },
  async checkBand({ role, policyVersion }) {
    return role === 'synthetic_hold'
      ? { result: 'unknown', reason: 'policy_unavailable' }
      : { result: 'within_band', ruleId: 'synthetic-band-v1', policyVersion };
  },
  async draftReview(reviewer, _facts, band, round) {
    const hold = reviewer === 'hr' && band?.result === 'unknown';
    return {
      reviewer, round, verdict: hold ? 'hold' : 'pass',
      reasons: [hold
        ? { text: 'The synthetic pay policy could not be checked.', factIds: ['f-band'] }
        : { text: 'The synthetic résumé describes retry and recovery.', factIds: ['synthetic-task-api', 'synthetic-recovery'] }],
      openIssues: hold ? ['compensation_policy_unavailable'] : [],
    };
  },
  async crossReview(_who, mine) {
    return { updated: mine, keptOrChanged: 'kept', becauseFactIds: [], note: '' };
  },
  async recheck() { return []; },
  async publish() { return { url: 'https://notion.test/synthetic-card' }; },
};
