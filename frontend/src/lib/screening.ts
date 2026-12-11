// F6 화면 상태 규칙. 조회 결과 하나를 "결론 한 문장 + 단계 4개 + 지금 할 일 하나"로 바꾼다.
// 화면 그리기(view.ts)와 네트워크(app.ts)는 여기 없다. 이 파일은 계약 예시로 단위 테스트한다.
import { DEFAULT_ERROR_MESSAGES, type ApiError, type ApiResult, type Dossier, type ScreenRequest } from './api.ts';

export type Tone = 'idle' | 'wait' | 'action' | 'done' | 'error';

// 색만으로 구분하지 않도록 기호와 글자를 같이 쓴다.
export interface Phase {
  tone: Tone;
  mark: '○' | '◌' | '✓' | '!';
  text: string;
}

export type Screen =
  | { kind: 'form'; draft: ScreenRequest; submitting: boolean; error: ApiError | null }
  | {
      kind: 'track';
      threadId: string;
      request: ScreenRequest | null;
      dossier: Dossier | null;
      // 마지막 조회에서 생긴 문제. 일시 오류면 마지막 결과를 그대로 두고 경고만 띄운다.
      problem: ApiError | null;
      // 자동 조회를 상한 때문에 멈췄는지
      halted: boolean;
      // 마지막으로 서버에 물어본 시각(화면 표시용 글자)
      checkedAt?: string;
    };

export type Action =
  | { kind: 'submit'; label: string }
  | { kind: 'open-approval'; label: string; href: string }
  | { kind: 'open-result'; label: string; href: string }
  | { kind: 'recheck'; label: string }
  | { kind: 'retry-now'; label: string }
  | { kind: 'restart'; label: string };

export type StepState = 'todo' | 'current' | 'done' | 'error';

export interface StepView {
  n: 1 | 2 | 3 | 4;
  title: string;
  state: StepState;
  // 끝난 단계를 한 줄로 접을 때 제목 옆에 붙는 요약
  note?: string;
}

export interface PollPolicy {
  intervalMs: number;
  maxDelayMs: number;
  maxPolls: number;
}

export type PollNext = { action: 'poll'; delayMs: number } | { action: 'stop'; reason: 'terminal' | 'blocked' | 'limit' };

const REC: Record<string, string> = {
  advance_to_interview: '면접 진행',
  hold_for_compensation: '보상 확인 전 보류',
  advance_with_level_review: '직급 검토 조건으로 면접 진행',
  advance_with_admin_approval: '관리자 승인으로 면접 진행',
};
const CHANGE: Record<string, string> = { retained: '의견 유지', qualified: '조건 추가', revised: '의견 바꿈' };
const KIND: Record<string, string> = {
  document_claim: '이력서 주장',
  verified_fact: '확인된 사실',
  policy_result: '규정 조회 결과',
  policy_clause: '규정 조항',
};

// 모르는 코드는 지어내지 않고 원래 값을 보여 준다.
export const recLabel = (code: string): string => REC[code] ?? code;
export const changeLabel = (code: string): string => CHANGE[code] ?? code;
export const kindLabel = (code: string): string => KIND[code] ?? code;

export function safeHttpUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

// 일시 오류: 잠시 뒤 다시 물으면 나아질 수 있는 것
export function isTransient(error: ApiError): boolean {
  return error.kind === 'network' || error.kind === 'server';
}

// 더 물어도 바뀌지 않는 상태
export function isTerminal(d: Dossier): boolean {
  if (d.status === 'failed') return true;
  if (d.status === 'completed') return d.publication.status !== 'pending_confirmation';
  return false;
}

export function nextPoll(result: ApiResult<Dossier>, count: { polls: number; failures: number }, policy: PollPolicy): PollNext {
  if (result.ok) {
    if (isTerminal(result.data)) return { action: 'stop', reason: 'terminal' };
  } else if (!isTransient(result.error)) {
    return { action: 'stop', reason: 'blocked' };
  }
  if (count.polls >= policy.maxPolls) return { action: 'stop', reason: 'limit' };
  if (result.ok) return { action: 'poll', delayMs: policy.intervalMs };
  const delayMs = Math.min(policy.intervalMs * 2 ** Math.max(1, count.failures), policy.maxDelayMs);
  return { action: 'poll', delayMs };
}

function consensusText(d: Dossier): string {
  if (d.isConsensus === true) return '합의함';
  if (d.isConsensus === false) return '합의 못함';
  return '합의 여부 정보 없음';
}

function adminApproved(d: Dossier): boolean {
  return d.adminReview?.status === 'approved';
}

export function stepsOf(d: Dossier): StepView[] {
  const s1: StepView = { n: 1, title: '접수', state: 'todo' };
  const s2: StepView = { n: 2, title: '기술 · HR 심사', state: 'todo' };
  const s3: StepView = { n: 3, title: '결론', state: 'todo' };
  const s4: StepView = { n: 4, title: 'Notion 발행', state: 'todo' };

  if (d.status === 'queued') {
    s1.state = 'current';
    return [s1, s2, s3, s4];
  }
  s1.state = 'done';
  s1.note = '접수됨';

  if (d.status === 'processing') {
    s2.state = 'current';
    return [s1, s2, s3, s4];
  }
  if (d.status === 'failed') {
    s2.state = 'error';
    return [s1, s2, s3, s4];
  }
  s2.state = 'done';
  s2.note = `재심의 ${d.reconciliationAttempts}회 · ${consensusText(d)}`;

  if (d.status === 'needs_review') {
    s3.state = 'current';
    return [s1, s2, s3, s4];
  }

  // completed
  if (d.finalDecision === null) {
    s3.state = 'error';
    s3.note = '결론 정보 없음';
  } else {
    s3.state = 'done';
    s3.note = `${adminApproved(d) ? '관리자 승인' : '합의'} · ${recLabel(d.finalDecision.code)}`;
  }
  const pub = d.publication.status;
  if (pub === 'published') {
    s4.state = 'done';
    s4.note = '발행 완료';
  } else if (pub === 'failed') {
    s4.state = 'error';
  } else if (pub === 'not_requested') {
    s4.state = 'done';
    s4.note = '발행 요청 없음';
  } else {
    s4.state = 'current';
  }
  return [s1, s2, s3, s4];
}

const P = {
  form: { tone: 'idle', mark: '○', text: '입력 전' },
  queued: { tone: 'wait', mark: '◌', text: '접수됨' },
  processing: { tone: 'wait', mark: '◌', text: '심사 중' },
  admin: { tone: 'action', mark: '!', text: '관리자 결정 필요' },
  review: { tone: 'action', mark: '!', text: '사람 검토 필요' },
  pubWait: { tone: 'wait', mark: '◌', text: '발행 확인 중' },
  pubUnconfirmed: { tone: 'wait', mark: '◌', text: '발행 여부 미확인' },
  pubNone: { tone: 'done', mark: '✓', text: '발행 요청 없음' },
  published: { tone: 'done', mark: '✓', text: '발행 완료' },
  pubFailed: { tone: 'error', mark: '!', text: '발행 실패' },
  failed: { tone: 'error', mark: '!', text: '심사 실패' },
  first: { tone: 'wait', mark: '◌', text: '확인 중' },
  noAnswer: { tone: 'error', mark: '!', text: '응답 없음' },
} as const satisfies Record<string, Phase>;

// 지금 단계 칩. 심사 결과(dossier) 기준.
export function phaseOf(d: Dossier, halted = false): Phase {
  switch (d.status) {
    case 'queued':
      return P.queued;
    case 'processing':
      return P.processing;
    case 'failed':
      return P.failed;
    case 'needs_review':
      return d.adminReview?.status === 'pending_approval' ? P.admin : P.review;
    case 'completed':
      switch (d.publication.status) {
        case 'published':
          return P.published;
        case 'failed':
          return P.pubFailed;
        case 'pending_confirmation':
          return halted ? P.pubUnconfirmed : P.pubWait;
        case 'not_requested':
          return P.pubNone;
      }
  }
}

function blockedVerdict(error: ApiError): { phase: Phase; sentence: string } {
  switch (error.kind) {
    case 'forbidden':
      return { phase: { tone: 'error', mark: '!', text: '조회 불가' }, sentence: DEFAULT_ERROR_MESSAGES.forbidden };
    case 'not_found':
      return { phase: { tone: 'error', mark: '!', text: '찾을 수 없음' }, sentence: '이 접수 번호로 심사를 찾지 못했습니다.' };
    case 'unsupported_status':
      return {
        phase: { tone: 'error', mark: '!', text: '모르는 상태' },
        sentence: `서버가 이 화면이 모르는 상태 값 "${error.receivedStatus ?? ''}"을 보내 결과를 표시하지 않았습니다.`,
      };
    case 'invalid_response':
      return { phase: { tone: 'error', mark: '!', text: '응답 형식 오류' }, sentence: '서버 응답 형식이 약속과 달라 결과를 표시하지 않았습니다.' };
    case 'unauthorized':
      return { phase: { tone: 'error', mark: '!', text: '로그인 필요' }, sentence: error.message };
    default:
      return { phase: { tone: 'error', mark: '!', text: '조회 실패' }, sentence: error.message };
  }
}

const stoppedVerdict = (lastKnown: string): string => `${lastKnown} 자동 확인을 멈췄습니다.`;

// 단계 목록 위와 읽기 프로그램에 같은 결론을 전달한다.
export function verdictOf(screen: Screen): { phase: Phase; sentence: string } {
  if (screen.kind === 'form') return { phase: P.form, sentence: '심사할 이력서 파일과 직무를 넣고 보내 주세요.' };
  const { dossier: d, problem, halted } = screen;
  if (problem && !isTransient(problem)) return blockedVerdict(problem);
  if (d === null) {
    if (halted) return { phase: P.noAnswer, sentence: stoppedVerdict('아직 서버에서 심사 결과를 받지 못했습니다.') };
    return problem
      ? { phase: P.noAnswer, sentence: '서버 응답을 받지 못해 잠시 뒤 다시 확인합니다.' }
      : { phase: P.first, sentence: '접수됐습니다. 첫 결과를 확인하는 중입니다.' };
  }
  const phase = phaseOf(d, halted);
  const open = d.conflictReasons.filter((c) => !c.resolved).length;
  switch (d.status) {
    case 'queued':
      return { phase, sentence: halted ? stoppedVerdict('마지막 확인 때 심사 차례를 기다리고 있었습니다.') : '접수됐고 심사 차례를 기다리는 중입니다.' };
    case 'processing': {
      const round = d.peerRounds.length;
      if (halted) {
        const lastKnown = round > 0 ? `마지막 확인 때 라운드 ${round}를 진행 중이었습니다.` : '마지막 확인 때 기술·HR 심사를 진행 중이었습니다.';
        return { phase, sentence: stoppedVerdict(lastKnown) };
      }
      const head = round > 0 ? `라운드 ${round}에서` : '지금';
      return {
        phase,
        sentence: open > 0 ? `${head} 기술과 HR 의견이 달라 심사를 계속하는 중입니다.` : `${head} 기술·HR 심사를 진행하는 중입니다.`,
      };
    }
    case 'failed':
      return { phase, sentence: '심사가 중간에 실패해 결론이 나지 않았습니다.' };
    case 'needs_review': {
      const adminPending = d.adminReview?.status === 'pending_approval';
      if (halted) {
        const lastKnown = adminPending ? '마지막 확인 때 관리자 결정을 기다리고 있었습니다.' : `마지막 확인 때 미해결 이견 ${open}건이 있었습니다.`;
        return { phase, sentence: stoppedVerdict(lastKnown) };
      }
      return adminPending
        ? { phase, sentence: '기술과 HR 의견이 합의되지 않아 관리자 결정을 기다리고 있습니다.' }
        : { phase, sentence: `남은 이견 ${open}건이 있어 사람의 검토를 기다리고 있습니다.` };
    }
    case 'completed': {
      if (d.finalDecision === null) {
        const sentence = '심사는 끝났지만 서버가 결론을 보내지 않았습니다.';
        return { phase, sentence: halted && d.publication.status === 'pending_confirmation' ? stoppedVerdict(sentence) : sentence };
      }
      const who = adminApproved(d) ? '관리자 승인으로 ' : '';
      const rec = `‘${recLabel(d.finalDecision.code)}’`;
      switch (d.publication.status) {
        case 'published':
          return { phase, sentence: `${who}결론은 ${rec}이며 Notion에 발행됐습니다.` };
        case 'failed':
          return { phase, sentence: `${who}결론은 ${rec}이지만 Notion에 발행하지 못했습니다.` };
        case 'pending_confirmation':
          return {
            phase,
            sentence: halted
              ? stoppedVerdict(`${who}결론은 ${rec}이며 마지막 확인 때 Notion 발행 여부는 미확인이었습니다.`)
              : `${who}결론은 ${rec}이며 Notion 발행을 확인하는 중입니다.`,
          };
        case 'not_requested':
          return { phase, sentence: `${who}결론은 ${rec}이며 Notion 발행은 요청하지 않았습니다.` };
      }
    }
  }
}

// 상태마다 채운 버튼은 최대 하나. 기다리는 상태에는 없다.
export function primaryActionOf(screen: Screen): Action | null {
  if (screen.kind === 'form') return { kind: 'submit', label: screen.submitting ? '보내는 중…' : '심사 시작' };
  const { dossier: d, problem, halted } = screen;
  if (problem && !isTransient(problem)) return { kind: 'restart', label: '새 심사 시작' };
  const retry: Action | null = problem || halted ? { kind: 'retry-now', label: '지금 다시 확인' } : null;
  if (d === null) return retry;
  if (d.status === 'failed') return { kind: 'restart', label: '새 심사 시작' };
  if (d.status === 'needs_review' && d.adminReview?.status === 'pending_approval') {
    const href = safeHttpUrl(d.adminReview.card.url);
    if (href) return { kind: 'open-approval', label: 'Notion 승인 카드 열기', href };
  }
  if (d.status === 'completed') {
    if (d.publication.status === 'published') {
      const href = safeHttpUrl(d.publication.url);
      return href ? { kind: 'open-result', label: 'Notion 결과 열기', href } : null;
    }
    if (d.publication.status === 'failed') return { kind: 'recheck', label: '발행 상태 다시 확인' };
  }
  return retry;
}
