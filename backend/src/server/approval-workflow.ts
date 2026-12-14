import type { CardKind, CardPublisher, CardRef, ScreeningCard } from '../contracts/index.js';
import type { SavedDossier, screeningJobs } from '../persistence/screening-jobs.js';
import {
  cardReference, heldScreening, referencesKnownFacts, trialAdmin, trialOwner, type AdminApprovalInput, type HeldScreening,
} from '../contracts/index.js';
import { dossier } from '../contracts/index.js';

function approvalKey(threadId: string) {
  return `${threadId}:admin-review:v1`;
}

function finalKey(threadId: string, version: string) {
  return `${threadId}:${version}`;
}

function deliveryStatus(card: CardRef | null, payloadInvalid: boolean) {
  if (card) return 'published';
  return payloadInvalid ? 'failed' : 'pending_confirmation';
}

function finalPublication(job: SavedDossier, version: string) {
  return {
    status: deliveryStatus(job.final_card, job.final_card_payload_invalid),
    key: finalKey(job.thread_id, version),
    pageId: job.final_card?.pageId ?? null,
    url: job.final_card?.url ?? null,
    error: job.final_card_payload_invalid ? { code: 'card_payload_invalid' } : null,
  };
}

export function screeningDossier(job: SavedDossier) {
  const base = dossier(job.thread_id, job.completed_result, job.execution_failed);
  if (!job.held_result) {
    return job.owner_id === trialOwner && job.completed_result
      ? { ...base, publication: finalPublication(job, job.completed_result.finalDecision.version) }
      : base;
  }
  const { state, adminReviewRequest } = job.held_result;
  const approval = job.approval;
  return {
    ...base,
    ...state,
    status: approval ? 'completed' : 'needs_review',
    finalDecision: approval?.finalDecision ?? null,
    interviewQuestions: approval?.interviewQuestions ?? state.interviewQuestions,
    adminReview: {
      ...adminReviewRequest,
      status: approval ? 'approved' : 'pending_approval',
      requestKey: approvalKey(job.thread_id),
      card: {
        status: deliveryStatus(job.approval_card, job.approval_card_payload_invalid),
        pageId: job.approval_card?.pageId ?? null,
        url: job.approval_card?.url ?? null,
      },
      approval: approval ? { eventId: approval.eventId, verifiedAdminId: approval.verifiedAdminId } : null,
    },
    publication: approval ? finalPublication(job, approval.finalDecision.version) : base.publication,
  };
}

export function screeningApprovals(
  jobs: ReturnType<typeof screeningJobs>,
  publisher?: CardPublisher,
  onUnavailable: (kind: CardKind) => void = () => {},
) {
  async function deliver(job: SavedDossier, card: ScreeningCard, cardPublisher: CardPublisher) {
    const readCard = () => cardPublisher.find(card.kind, card.key);
    const existing = await attempt(readCard, card.kind);
    if (existing === undefined) return;
    let confirmed = existing;
    if (confirmed === null) {
      const claimed = card.kind === 'approval' ? job.approval_card_claimed : job.final_card_claimed;
      if (claimed) return;
      let createCard: () => Promise<CardRef>;
      try {
        createCard = cardPublisher.prepareCreate?.(card) ?? (() => cardPublisher.create(card));
      } catch {
        await jobs.recordInvalidCardPayload(job.thread_id, card.kind);
        onUnavailable(card.kind);
        return;
      }
      // Commit the claim before sending the create. A lost create response permits lookup only.
      if (!await jobs.claimCard(job.thread_id, card.kind)) return;
      const created = await attempt(createCard, card.kind);
      if (!created) return;
      confirmed = created;
    }
    await confirmCard(job, card.kind, confirmed);
  }

  async function confirmCard(job: SavedDossier, kind: CardKind, candidate: CardRef) {
    const reference = cardReference.safeParse(candidate);
    if (!reference.success || (kind === 'final' && job.approval_card &&
        (reference.data.pageId === job.approval_card.pageId || reference.data.url === job.approval_card.url))) {
      onUnavailable(kind);
      return false;
    }
    await jobs.confirmCard(job.thread_id, kind, reference.data);
    return true;
  }

  async function attempt<T extends CardRef | null>(operation: () => Promise<T>, kind: CardKind) {
    try {
      return await operation();
    } catch {
      onUnavailable(kind);
      return undefined;
    }
  }

  async function deliverApproval(job: SavedDossier, cardPublisher: CardPublisher) {
    if (!job.held_result || job.approval_card) return;
    const { adminReviewRequest: request, state } = job.held_result;
    const selectedIds = new Set([...request.evidenceIds, ...request.checks.flatMap(check => check.evidenceIds)]);
    await deliver(job, {
      kind: 'approval',
      key: approvalKey(job.thread_id),
      title: '심사 결과 관리자 승인 요청',
      sections: [
        `미합의 사유: ${request.reason}`,
        ...request.checks.map(check => `확인할 내용: ${check.question} [${check.evidenceIds.join(', ')}]`),
        ...state.resumeFacts.filter(fact => selectedIds.has(fact.id))
          .map(fact => `근거 ${fact.id}: ${fact.statement}`),
      ],
    }, cardPublisher);
  }

  async function deliverFinal(job: SavedDossier, cardPublisher: CardPublisher) {
    if (job.final_card) return;
    const decision = job.approval?.finalDecision ?? job.completed_result?.finalDecision;
    if (!decision) return;
    const questions = job.approval?.interviewQuestions ??
      job.held_result?.state.interviewQuestions ?? job.completed_result?.interviewQuestions ?? [];
    const sections = [
      `결정: ${decision.code}`,
      `결정 근거: ${decision.evidenceIds.join(', ')}`,
      ...questions.map(question => `면접 질문: ${question.text}`),
    ];
    if (job.approval) {
      sections.push(`승인 사유: ${job.approval.finalDecision.reason}`, `확인된 관리자: ${job.approval.verifiedAdminId}`);
    }
    await deliver(job, {
      kind: 'final',
      key: finalKey(job.thread_id, decision.version),
      title: job.approval ? '관리자 승인 후 심사 결과' : '합성 서류 심사 결과',
      sections,
    }, cardPublisher);
  }

  return {
    async recordHeld(threadId: string, result: HeldScreening) {
      await jobs.hold(threadId, heldScreening.parse(result));
      if (!publisher) return;
      const job = await jobs.find(threadId);
      if (job) await deliverApproval(job, publisher);
    },

    async deliverTrial(threadId: string) {
      if (!publisher) return;
      const job = await jobs.find(threadId);
      if (!job || job.owner_id !== trialOwner) return;
      if (job.approval || job.completed_result) await deliverFinal(job, publisher);
      else await deliverApproval(job, publisher);
    },

    async approve(threadId: string, input: AdminApprovalInput, verifiedAdminId: string) {
      let job = await jobs.find(threadId);
      if (!job || (verifiedAdminId === trialAdmin && job.owner_id !== trialOwner)) return { kind: 'not_found' } as const;
      const { held_result: heldResult } = job;
      const requestKey = approvalKey(job.thread_id);
      if (!publisher || !heldResult || input.requestKey !== requestKey ||
          (!job.approval_card && !job.approval_card_claimed)) {
        return { kind: 'conflict' } as const;
      }
      const { finalDecision, interviewQuestions } = input;
      const inputEvidence = [...finalDecision.evidenceIds, ...(interviewQuestions ?? []).flatMap(question => question.evidenceIds)];
      if (!referencesKnownFacts(heldResult.state.resumeFacts, inputEvidence)) {
        return { kind: 'invalid_evidence' } as const;
      }

      if (!job.approval_card) {
        const existing = await attempt(() => publisher.find('approval', requestKey), 'approval');
        if (!existing || !await confirmCard(job, 'approval', existing)) return { kind: 'conflict' } as const;

        const confirmed = await jobs.find(job.thread_id);
        if (!confirmed?.approval_card) return { kind: 'conflict' } as const;
        job = confirmed;
      }

      const recorded = await jobs.approve(job.thread_id, {
        eventId: input.eventId, verifiedAdminId, finalDecision, interviewQuestions,
      });
      if (!recorded) return { kind: 'conflict' } as const;

      await deliverFinal({ ...job, approval: {
        eventId: input.eventId, verifiedAdminId, finalDecision, interviewQuestions,
      } }, publisher);
      const updated = await jobs.find(job.thread_id);
      return updated ? { kind: 'accepted', dossier: screeningDossier(updated) } as const : { kind: 'not_found' } as const;
    },
  };
}
