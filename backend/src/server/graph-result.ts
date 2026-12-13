import type { S } from '../graph/state.js';
import type { PeerRound, Review } from '../graph/types.js';
import { heldScreening, referencesKnownFacts } from '../contracts/index.js';
import { completedScreening } from '../contracts/index.js';

const verdictCode = {
  pass: 'advance_to_interview',
  fail: 'decline',
  hold: 'hold_for_review',
} as const;

const factKind = {
  claim: 'document_claim',
  verified: 'verified_fact',
  compensation: 'policy_result',
} as const;

function evidenceIds(reasons: Review['reasons']) {
  return [...new Set(reasons.flatMap(reason => reason.factIds))];
}

function review(reviewer: Review) {
  return {
    recommendation: verdictCode[reviewer.verdict],
    reason: reviewer.reasons.map(reason => reason.text).join(' · ') ||
      reviewer.openIssues.join(' · ') || reviewer.verdict,
    evidenceIds: evidenceIds(reviewer.reasons),
  };
}

function roundReview(entry: PeerRound & { review: Review }) {
  return {
    ...review(entry.review),
    reason: entry.note || review(entry.review).reason,
    change: entry.keptOrChanged === 'kept' ? 'retained' : 'revised',
    evidenceIds: [...new Set([...evidenceIds(entry.review.reasons), ...entry.becauseFactIds])],
  };
}

function hasReview(entry: PeerRound | undefined): entry is PeerRound & { review: Review } {
  return entry?.review !== undefined;
}

function peerRounds(entries: PeerRound[]) {
  const byId = new Map(entries.map(entry => [entry.roundId, entry]));
  return entries.flatMap(tech => {
    if (tech.reviewer !== 'tech' || !hasReview(tech)) return [];
    const roundId = tech.roundId.replace(/-tech$/, '');
    const hr = byId.get(`${roundId}-hr`);
    if (!hasReview(hr)) return [];
    return [{
      roundId,
      conflictId: tech.conflictId ?? null,
      techReview: roundReview(tech),
      hrReview: roundReview(hr),
    }];
  });
}

function dossierFacts(result: S) {
  return result.resumeFacts.map(fact => {
    const sources = fact.sources.map(({ docId, page, quote }) => {
      const band = result.compensation;
      if (fact.id === 'f-band' && band?.ruleId && band.policyVersion) {
        return { ruleId: band.ruleId, policyVersion: band.policyVersion };
      }
      if (page > 0) return { documentId: docId, page };
      return { documentId: docId, section: quote || 'policy' };
    });
    const [source] = sources;
    if (!source) throw new Error('Graph fact has no source');
    return {
      id: fact.id,
      kind: factKind[fact.kind],
      statement: fact.text,
      source,
      ...(sources.length > 1 ? { sources } : {}),
    };
  });
}

export function mapResult(result: S) {
  const history = {
    resumeFacts: dossierFacts(result),
    techReview: result.techReview && review(result.techReview),
    hrReview: result.hrReview && review(result.hrReview),
    peerRounds: peerRounds(result.peerRounds),
    conflictReasons: result.conflictReasons.map(({ id, topic, resolved, factIds }) =>
      ({ id, reason: topic, resolved, evidenceIds: factIds })),
    reconciliationAttempts: result.reconciliationAttempts,
    interviewQuestions: result.interviewQuestionsWithEvidence ?? [],
  };

  if (result.status === 'published' && result.isConsensus && result.finalDecision) {
    const decisionEvidence = evidenceIds(result.finalDecision.reasons);
    if (decisionEvidence.length === 0 || !referencesKnownFacts(history.resumeFacts, decisionEvidence) ||
        history.interviewQuestions.some(question => question.evidenceIds.length === 0 ||
          !referencesKnownFacts(history.resumeFacts, question.evidenceIds))) {
      throw new Error('Final decision or interview question lacks known evidence');
    }
    return completedScreening.parse({
      ...history,
      isConsensus: true,
      finalDecision: {
        code: verdictCode[result.finalDecision.verdict],
        version: 'synthetic-decision-v1',
        evidenceIds: decisionEvidence,
      },
    });
  }

  if (result.status !== 'needs_review' || result.isConsensus || result.finalDecision) {
    throw new Error('Graph has no terminal screening result');
  }
  const knownIds = new Set(history.resumeFacts.map(fact => fact.id));
  const open = history.conflictReasons
    .filter(conflict => !conflict.resolved)
    .map(conflict => ({
      ...conflict,
      evidenceIds: [...new Set(conflict.evidenceIds)].filter(id => knownIds.has(id)),
    }))
    .find(conflict => conflict.evidenceIds.length > 0);

  if (!open) throw new Error('Graph hold has no unresolved conflict with known evidence');
  return heldScreening.parse({
    status: 'needs_review',
    state: { ...history, isConsensus: false, finalDecision: null },
    adminReviewRequest: {
      conflictId: open.id,
      reason: open.reason,
      evidenceIds: open.evidenceIds.slice(0, 20),
      checks: [{
        id: 'check-1',
        question: `미해결 심사 항목을 확인해 주세요. (${open.reason})`,
        evidenceIds: open.evidenceIds.slice(0, 20),
      }],
    },
  });
}
