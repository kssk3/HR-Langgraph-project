// F3 API 호출부: 지원서 제출(POST)과 dossier 조회(GET).
// 계약 출처: docs/contracts/http.v1.json (fixture 1.0.0, provisional).
// 서버 응답은 런타임에 검사하고, 모르는 상태 값은 아는 값으로 바꾸지 않고 오류로 돌려준다.

export const DOSSIER_STATUSES = ['queued', 'processing', 'needs_review', 'failed', 'completed'] as const;
export type DossierStatus = (typeof DOSSIER_STATUSES)[number];

export const PUBLICATION_STATUSES = ['not_requested', 'pending_confirmation', 'published', 'failed'] as const;
export type PublicationStatus = (typeof PUBLICATION_STATUSES)[number];

// 결정 195: 재심의 2회 뒤 미합의 건은 Notion 승인 대기 카드로 관리자 확인을 받는다.
export const ADMIN_REVIEW_STATUSES = ['pending_approval', 'approved'] as const;
export type AdminReviewStatus = (typeof ADMIN_REVIEW_STATUSES)[number];

// 서버가 안내 문구를 주지 않았을 때 쓰는 한국어 기본 문구. 서버 문구가 있으면 그대로 쓴다.
// 결정 195: dossier 조회(GET) 403은 서버 문구와 관계없이 아래 고정 문구를 쓴다.
export const DEFAULT_ERROR_MESSAGES = {
  forbidden: '이 심사 결과를 조회할 권한이 없습니다.',
  conflict: '이미 사용한 요청 키입니다.',
  unauthorized: '로그인이 필요합니다.',
  generic: '요청을 처리하지 못했습니다.',
} as const;

export interface ScreenRequest {
  drive_file_id: string;
  role: string;
  idempotency_key: string;
}

export interface ScreenAccepted {
  thread_id: string;
}

export interface Review {
  recommendation: string;
  reason: string;
  evidenceIds: string[];
}

export interface RoundReview extends Review {
  change: string;
}

export interface ResumeFact {
  id: string;
  kind: string;
  statement: string;
  source: Record<string, unknown>;
  sources?: Record<string, unknown>[];
}

export interface PeerRound {
  roundId: string;
  conflictId: string | null;
  techReview: RoundReview;
  hrReview: RoundReview;
}

export interface ConflictReason {
  id: string;
  reason: string;
  resolved: boolean;
  evidenceIds: string[];
  resolution?: string;
}

export interface FinalDecision {
  code: string;
  version: string;
  reason?: string;
  evidenceIds: string[];
}

export interface InterviewQuestion {
  text: string;
  evidenceIds: string[];
}

export interface Publication {
  status: PublicationStatus;
  key: string | null;
  pageId: string | null;
  url: string | null;
  error: { code: string } | null;
}

export interface AdminReviewCheck {
  id: string;
  question: string;
  evidenceIds: string[];
}

// 관리자 승인 대기 카드. 최종 결과 카드(publication)와 키·URL이 다르다.
export interface AdminReviewCard {
  status: PublicationStatus;
  pageId: string | null;
  url: string | null;
}

export interface AdminApproval {
  eventId: string;
  verifiedAdminId: string;
}

export interface AdminReview {
  status: AdminReviewStatus;
  requestKey: string;
  conflictId: string;
  reason: string;
  checks: AdminReviewCheck[];
  evidenceIds: string[];
  card: AdminReviewCard;
  approval: AdminApproval | null;
}

export interface ErrorInfo {
  code: string;
  message: string;
}

export interface Dossier {
  thread_id: string;
  status: DossierStatus;
  resumeFacts: ResumeFact[];
  techReview: Review | null;
  hrReview: Review | null;
  peerRounds: PeerRound[];
  conflictReasons: ConflictReason[];
  reconciliationAttempts: number;
  isConsensus: boolean | null;
  finalDecision: FinalDecision | null;
  interviewQuestions: InterviewQuestion[];
  publication: Publication;
  error: ErrorInfo | null;
  // 관리자 확인이 필요한 건에만 있다. 없으면 키 자체가 없다.
  adminReview?: AdminReview;
}

// 계획서 F3의 오류 분류: 입력 오류·권한·없음·충돌·서버·네트워크 + 응답 형식 오류·모르는 상태.
export type ApiErrorKind =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'server'
  | 'network'
  | 'invalid_response'
  | 'unsupported_status';

export interface ApiError {
  kind: ApiErrorKind;
  httpStatus: number | null;
  code: string | null;
  message: string;
  // unsupported_status일 때 서버가 보낸 원래 값. 화면은 이 값을 그대로 보여 준다.
  receivedStatus?: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
}

export interface ApiClient {
  submitScreening(request: ScreenRequest): Promise<ApiResult<ScreenAccepted>>;
  getDossier(threadId: string): Promise<ApiResult<Dossier>>;
}

class ShapeError extends Error {}

function fail(path: string, expected: string): never {
  throw new ShapeError(`${path}: expected ${expected}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(path, 'object');
  return value;
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'string');
  return value;
}

function nonEmptyStr(value: unknown, path: string): string {
  const s = str(value, path);
  if (s.length === 0) fail(path, 'non-empty string');
  return s;
}

function strOrNull(value: unknown, path: string): string | null {
  return value === null ? null : str(value, path);
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'boolean');
  return value;
}

function array<T>(value: unknown, path: string, item: (v: unknown, p: string) => T): T[] {
  if (!Array.isArray(value)) fail(path, 'array');
  return value.map((v, i) => item(v, `${path}[${i}]`));
}

function strArray(value: unknown, path: string): string[] {
  return array(value, path, str);
}

function nullable<T>(value: unknown, path: string, parse: (v: unknown, p: string) => T): T | null {
  return value === null ? null : parse(value, path);
}

function parseReview(value: unknown, path: string): Review {
  const r = record(value, path);
  return {
    recommendation: str(r['recommendation'], `${path}.recommendation`),
    reason: str(r['reason'], `${path}.reason`),
    evidenceIds: strArray(r['evidenceIds'], `${path}.evidenceIds`),
  };
}

function parseRoundReview(value: unknown, path: string): RoundReview {
  const r = record(value, path);
  return { ...parseReview(r, path), change: str(r['change'], `${path}.change`) };
}

function parseFact(value: unknown, path: string): ResumeFact {
  const r = record(value, path);
  return {
    id: str(r['id'], `${path}.id`),
    kind: str(r['kind'], `${path}.kind`),
    statement: str(r['statement'], `${path}.statement`),
    source: record(r['source'], `${path}.source`),
    ...(r['sources'] === undefined ? {} : {
      sources: array(r['sources'], `${path}.sources`, record),
    }),
  };
}

function parsePeerRound(value: unknown, path: string): PeerRound {
  const r = record(value, path);
  return {
    roundId: str(r['roundId'], `${path}.roundId`),
    conflictId: nullable(r['conflictId'], `${path}.conflictId`, str),
    techReview: parseRoundReview(r['techReview'], `${path}.techReview`),
    hrReview: parseRoundReview(r['hrReview'], `${path}.hrReview`),
  };
}

function parseConflict(value: unknown, path: string): ConflictReason {
  const r = record(value, path);
  const conflict: ConflictReason = {
    id: str(r['id'], `${path}.id`),
    reason: str(r['reason'], `${path}.reason`),
    resolved: bool(r['resolved'], `${path}.resolved`),
    evidenceIds: strArray(r['evidenceIds'], `${path}.evidenceIds`),
  };
  if (r['resolution'] !== undefined) conflict.resolution = str(r['resolution'], `${path}.resolution`);
  return conflict;
}

function parseDecision(value: unknown, path: string): FinalDecision {
  const r = record(value, path);
  const decision: FinalDecision = {
    code: str(r['code'], `${path}.code`),
    version: str(r['version'], `${path}.version`),
    evidenceIds: strArray(r['evidenceIds'], `${path}.evidenceIds`),
  };
  if (r['reason'] !== undefined) decision.reason = str(r['reason'], `${path}.reason`);
  return decision;
}

function parseQuestion(value: unknown, path: string): InterviewQuestion {
  const r = record(value, path);
  return {
    text: str(r['text'], `${path}.text`),
    evidenceIds: strArray(r['evidenceIds'], `${path}.evidenceIds`),
  };
}

function parseErrorInfo(value: unknown, path: string): ErrorInfo {
  const r = record(value, path);
  return { code: str(r['code'], `${path}.code`), message: str(r['message'], `${path}.message`) };
}

class UnsupportedStatus extends Error {
  readonly field: string;
  readonly received: string;
  constructor(field: string, received: string) {
    super(`${field}: unsupported value "${received}"`);
    this.field = field;
    this.received = received;
  }
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown, path: string): T {
  const s = str(value, path);
  if (!(allowed as readonly string[]).includes(s)) throw new UnsupportedStatus(path, s);
  return s as T;
}

function parsePublication(value: unknown, path: string): Publication {
  const r = record(value, path);
  const publication: Publication = {
    status: oneOf(PUBLICATION_STATUSES, r['status'], `${path}.status`),
    key: strOrNull(r['key'], `${path}.key`),
    pageId: strOrNull(r['pageId'], `${path}.pageId`),
    url: strOrNull(r['url'], `${path}.url`),
    error: nullable(r['error'], `${path}.error`, (v, p) => ({ code: str(record(v, p)['code'], `${p}.code`) })),
  };
  // 발행 완료는 링크가 있어야 하고, 확인 대기·실패는 링크가 없어야 한다 (계약 README).
  if (publication.status === 'published' && publication.url === null) fail(`${path}.url`, 'URL when published');
  if (publication.status !== 'published' && publication.url !== null) fail(`${path}.url`, 'null unless published');
  if (publication.status === 'failed' && publication.error === null) fail(`${path}.error`, 'error when failed');
  // 발행을 요청한 뒤에는 확인 대기·실패여도 발행 키를 유지한다 (계약 README).
  if (publication.status !== 'not_requested' && publication.key === null) fail(`${path}.key`, 'key once publication is requested');
  return publication;
}

function parseCheck(value: unknown, path: string): AdminReviewCheck {
  const r = record(value, path);
  return {
    id: str(r['id'], `${path}.id`),
    question: nonEmptyStr(r['question'], `${path}.question`),
    evidenceIds: nonEmptyStrArray(r['evidenceIds'], `${path}.evidenceIds`),
  };
}

function nonEmptyStrArray(value: unknown, path: string): string[] {
  const items = strArray(value, path);
  if (items.length === 0) fail(path, 'at least one evidence id');
  return items;
}

function parseAdminReview(value: unknown, path: string): AdminReview {
  const r = record(value, path);
  const c = record(r['card'], `${path}.card`);
  const card: AdminReviewCard = {
    status: oneOf(PUBLICATION_STATUSES, c['status'], `${path}.card.status`),
    pageId: strOrNull(c['pageId'], `${path}.card.pageId`),
    url: strOrNull(c['url'], `${path}.card.url`),
  };
  if (card.status === 'published' && card.url === null) fail(`${path}.card.url`, 'URL when published');
  if (card.status !== 'published' && card.url !== null) fail(`${path}.card.url`, 'null unless published');

  const review: AdminReview = {
    status: oneOf(ADMIN_REVIEW_STATUSES, r['status'], `${path}.status`),
    requestKey: nonEmptyStr(r['requestKey'], `${path}.requestKey`),
    conflictId: str(r['conflictId'], `${path}.conflictId`),
    reason: nonEmptyStr(r['reason'], `${path}.reason`),
    checks: array(r['checks'], `${path}.checks`, parseCheck),
    evidenceIds: nonEmptyStrArray(r['evidenceIds'], `${path}.evidenceIds`),
    card,
    approval: nullable(r['approval'], `${path}.approval`, (v, p) => {
      const a = record(v, p);
      return {
        eventId: nonEmptyStr(a['eventId'], `${p}.eventId`),
        verifiedAdminId: nonEmptyStr(a['verifiedAdminId'], `${p}.verifiedAdminId`),
      };
    }),
  };
  // 관리자가 확인할 항목이 하나도 없으면 승인 요청이 성립하지 않는다.
  if (review.checks.length === 0) fail(`${path}.checks`, 'at least one item for the administrator');
  // 승인 대기에는 승인 기록이 없고, 승인 완료에는 확인된 관리자의 승인 기록이 있어야 한다.
  if (review.status === 'pending_approval' && review.approval !== null) fail(`${path}.approval`, 'null while pending approval');
  if (review.status === 'approved' && review.approval === null) fail(`${path}.approval`, 'verified approval when approved');
  return review;
}

export function parseDossier(value: unknown): Dossier {
  const r = record(value, 'dossier');
  const attempts = r['reconciliationAttempts'];
  if (typeof attempts !== 'number' || !Number.isInteger(attempts) || attempts < 0) {
    fail('dossier.reconciliationAttempts', 'non-negative integer');
  }
  const isConsensus = r['isConsensus'];
  if (isConsensus !== null && typeof isConsensus !== 'boolean') fail('dossier.isConsensus', 'boolean or null');

  const dossier: Dossier = {
    thread_id: nonEmptyStr(r['thread_id'], 'dossier.thread_id'),
    status: oneOf(DOSSIER_STATUSES, r['status'], 'dossier.status'),
    resumeFacts: array(r['resumeFacts'], 'dossier.resumeFacts', parseFact),
    techReview: nullable(r['techReview'], 'dossier.techReview', parseReview),
    hrReview: nullable(r['hrReview'], 'dossier.hrReview', parseReview),
    peerRounds: array(r['peerRounds'], 'dossier.peerRounds', parsePeerRound),
    conflictReasons: array(r['conflictReasons'], 'dossier.conflictReasons', parseConflict),
    reconciliationAttempts: attempts,
    isConsensus,
    finalDecision: nullable(r['finalDecision'], 'dossier.finalDecision', parseDecision),
    interviewQuestions: array(r['interviewQuestions'], 'dossier.interviewQuestions', parseQuestion),
    publication: parsePublication(r['publication'], 'dossier.publication'),
    error: nullable(r['error'], 'dossier.error', parseErrorInfo),
  };
  if (dossier.status === 'failed' && dossier.error === null) fail('dossier.error', 'error when status is failed');

  // F3-195-01: 보류(needs_review) 건은 재심의 횟수·합의 값과 관계없이 관리자 승인 대기 카드가 있어야 한다.
  // 재심의 2회 뒤 미합의로 완료(completed)된 건도 관리자 승인 기록 없이 받을 수 없다. 최종 발행 상태와 관계없이 거부한다.
  const needsAdminReview =
    dossier.status === 'needs_review' ||
    (dossier.status === 'completed' && dossier.reconciliationAttempts >= 2 && dossier.isConsensus === false);
  if (needsAdminReview && r['adminReview'] === undefined) {
    fail('dossier.adminReview', 'admin review for a held dossier or an unresolved dossier after two reconciliation rounds');
  }

  if (r['adminReview'] !== undefined) {
    const review = parseAdminReview(r['adminReview'], 'dossier.adminReview');
    dossier.adminReview = review;
    // 승인 대기 카드와 최종 발행을 섞지 않는다: 승인 전에는 최종 판정도 최종 카드도 없어야 한다.
    if (review.status === 'pending_approval') {
      if (dossier.publication.status !== 'not_requested') fail('dossier.publication.status', 'not_requested before admin approval');
      if (dossier.finalDecision !== null) fail('dossier.finalDecision', 'null before admin approval');
    }
    // 대기 카드와 최종 카드는 키와 URL이 달라야 한다.
    if (review.requestKey === dossier.publication.key) fail('dossier.publication.key', 'a key different from the approval card');
    if (review.card.url !== null && review.card.url === dossier.publication.url) {
      fail('dossier.publication.url', 'a URL different from the approval card');
    }
    if (review.card.pageId !== null && review.card.pageId === dossier.publication.pageId) {
      fail('dossier.publication.pageId', 'a Notion page different from the approval card');
    }
    // 관리자에게 보여 줄 근거는 이 dossier의 이력서 사실이어야 한다.
    const factIds = new Set(dossier.resumeFacts.map((f) => f.id));
    const cited = [...review.evidenceIds, ...review.checks.flatMap((c) => c.evidenceIds)];
    for (const id of cited) {
      if (!factIds.has(id)) fail('dossier.adminReview.evidenceIds', `an id from resumeFacts (got "${id}")`);
    }
  }
  return dossier;
}

function kindForHttpStatus(status: number): ApiErrorKind {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status >= 500) return 'server';
  // 400·422·413·429 등 나머지 4xx는 서버가 요청을 거절한 것이지 응답 형식 오류가 아니다.
  if (status >= 400) return 'invalid_request';
  return 'invalid_response';
}

type Operation = 'submit' | 'dossier';

function errorFromBody(httpStatus: number, body: unknown, operation: Operation): ApiError {
  const info = isRecord(body) && isRecord(body['error']) ? body['error'] : null;
  const code = info !== null && typeof info['code'] === 'string' ? info['code'] : null;
  const kind = kindForHttpStatus(httpStatus);
  if (kind === 'forbidden' && operation === 'dossier') {
    return { kind, httpStatus, code, message: DEFAULT_ERROR_MESSAGES.forbidden };
  }
  const fallback =
    kind === 'conflict' || kind === 'unauthorized' ? DEFAULT_ERROR_MESSAGES[kind] : `${DEFAULT_ERROR_MESSAGES.generic} (HTTP ${httpStatus})`;
  const message = info !== null && typeof info['message'] === 'string' && info['message'] !== '' ? info['message'] : fallback;
  return { kind, httpStatus, code, message };
}

function errorResult(error: ApiError): { ok: false; error: ApiError } {
  return { ok: false, error };
}

async function readJson(response: Response): Promise<{ ok: true; body: unknown } | { ok: false }> {
  try {
    return { ok: true, body: await response.json() };
  } catch {
    return { ok: false };
  }
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function call(path: string, init: RequestInit): Promise<{ ok: true; response: Response } | { ok: false; error: ApiError }> {
    try {
      return { ok: true, response: await doFetch(`${baseUrl}${path}`, init) };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return errorResult({ kind: 'network', httpStatus: null, code: null, message });
    }
  }

  async function handle<T>(response: Response, expectedStatus: number, operation: Operation, parse: (body: unknown) => T): Promise<ApiResult<T>> {
    const json = await readJson(response);
    if (response.status !== expectedStatus) {
      return errorResult(errorFromBody(response.status, json.ok ? json.body : null, operation));
    }
    if (!json.ok) {
      return errorResult({ kind: 'invalid_response', httpStatus: response.status, code: null, message: 'Response body is not JSON' });
    }
    try {
      return { ok: true, data: parse(json.body) };
    } catch (cause) {
      if (cause instanceof UnsupportedStatus) {
        return errorResult({
          kind: 'unsupported_status',
          httpStatus: response.status,
          code: null,
          message: cause.message,
          receivedStatus: cause.received,
        });
      }
      if (cause instanceof ShapeError) {
        return errorResult({ kind: 'invalid_response', httpStatus: response.status, code: null, message: cause.message });
      }
      throw cause;
    }
  }

  return {
    async submitScreening(request) {
      const sent = await call('/v1/candidate/screen', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(request),
      });
      if (!sent.ok) return sent;
      return handle(sent.response, 202, 'submit', (body) => ({
        thread_id: nonEmptyStr(record(body, 'accepted')['thread_id'], 'accepted.thread_id'),
      }));
    },

    async getDossier(threadId) {
      if (threadId.length === 0) {
        return errorResult({ kind: 'invalid_request', httpStatus: null, code: null, message: 'thread_id is required' });
      }
      const sent = await call(`/v1/candidate/${encodeURIComponent(threadId)}/dossier`, {
        method: 'GET',
        headers: { accept: 'application/json' },
      });
      if (!sent.ok) return sent;
      return handle(sent.response, 200, 'dossier', (body) => {
        const dossier = parseDossier(body);
        if (dossier.thread_id !== threadId) fail('dossier.thread_id', `"${threadId}" (requested thread)`);
        return dossier;
      });
    },
  };
}
