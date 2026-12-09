// F4 로컬 모의 서버의 상태 처리. docs/contracts/http.v1.json 예시만 돌려준다.
// 웹 표준 Request/Response만 쓰므로 Node 전용 코드는 server.ts에 둔다.
// 요청자 헤더와 시나리오 헤더, 401 응답은 모의 서버 전용이다. 실제 인증 방식은 아직 정해지지 않았다(docs/contracts/README.md).
// 실제 서버가 따라 하면 안 되는 모의 서버만의 동작:
// - 작업 진행은 조회(GET)할 때마다 한 단계씩만 일어난다. 화면이 두 번 조회하면 단계를 건너뛴 것처럼 보일 수 있다.
// - 단계별 예시는 서로 다른 실행에서 왔다. processing·held는 고정 근거 실행, published·publication-pending은
//   새 규칙 조항이 들어간 보충 실행이라(README), 단계 사이에 근거와 규칙 조항이 바뀌어 보일 수 있다.
// - 입력 세 값은 실제 서버처럼 앞뒤 공백만 지운다. 길이 상한, 모르는 필드 거절, NUL·짝 없는 서로게이트 거절은 따라 하지 않는다.

export const MOCK_HEADERS = {
  requester: 'x-mock-requester',
  scenario: 'x-mock-scenario',
} as const;

// 접수 뒤 조회할 때마다 한 단계씩 진행하고, 마지막 단계에 머문다.
const SCENARIO_STEPS = {
  published: ['queued', 'processing', 'published'],
  held: ['queued', 'processing', 'held'],
  'publication-pending': ['queued', 'processing', 'publication-pending'],
  'publication-failed': ['queued', 'processing', 'publication-failed'],
  failed: ['queued', 'failed'],
} as const satisfies Record<string, readonly string[]>;

export type DossierScenario = keyof typeof SCENARIO_STEPS;
export type Scenario = DossierScenario | 'intake-unavailable';
export const SCENARIOS = Object.keys(SCENARIO_STEPS) as DossierScenario[];
const DEFAULT_SCENARIO: DossierScenario = 'published';
const APPROVED_STEP = 'admin-approved-published';

// 예시 본문 속 thread_id 기준값. 응답할 때 실제 작업 ID로 바꾼다.
const FIXTURE_THREAD = 'thread-synthetic-above-band-01';

interface Example {
  httpStatus: number;
  body: unknown;
}
interface PostExample {
  request: Record<string, unknown>;
  response: Example;
  requesterId?: string;
}
interface Job {
  threadId: string;
  requesterId: string;
  steps: string[];
  // 다음 조회에서 돌려줄 단계 번호
  next: number;
}

export interface MockFixtures {
  http: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function need(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`mock fixtures: ${path} is missing`);
  return value;
}

function readExample(value: unknown, path: string): Example {
  const record = need(value, path);
  const status = record['httpStatus'];
  if (typeof status !== 'number') throw new Error(`mock fixtures: ${path}.httpStatus is missing`);
  return { httpStatus: status, body: record['body'] };
}

// 예시에 있는 기준 thread_id를 모든 문자열에서 실제 작업 ID로 바꾼다(publication.key 등 포함).
export function rebindThread(value: unknown, threadId: string): unknown {
  if (typeof value === 'string') return value.split(FIXTURE_THREAD).join(threadId);
  if (Array.isArray(value)) return value.map((item) => rebindThread(item, threadId));
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rebindThread(item, threadId)]));
  }
  return value;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function mockError(status: number, code: string, message: string): Response {
  return json(status, { error: { code, message } });
}

const INTAKE_FIELDS = ['drive_file_id', 'role', 'idempotency_key'] as const;

function sameRequest(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return INTAKE_FIELDS.every((key) => a[key] === b[key]);
}

export interface MockHandler {
  handle(request: Request): Promise<Response>;
}

export function createMockHandler(fixtures: MockFixtures): MockHandler {
  const http = need(fixtures.http, 'http');
  const postExamples = need(need(http['post'], 'post')['examples'], 'post.examples');
  const getExamples = need(need(http['get'], 'get')['examples'], 'get.examples');

  const dossiers = new Map<string, Example>();
  const neededSteps = new Set<string>([APPROVED_STEP, 'forbidden', 'not-found']);
  for (const steps of Object.values(SCENARIO_STEPS)) for (const step of steps) neededSteps.add(step);
  for (const name of neededSteps) dossiers.set(name, readExample(getExamples[name], `get.examples.${name}`));

  const posts = new Map<string, PostExample>();
  for (const name of ['accept', 'replay', 'invalid-request', 'intake-unavailable', 'same-file-role-new-key', 'same-key-different-requester']) {
    const record = need(postExamples[name], `post.examples.${name}`);
    const requesterId = record['requesterId'];
    posts.set(name, {
      request: need(record['request'], `post.examples.${name}.request`),
      response: readExample(record['response'], `post.examples.${name}.response`),
      ...(typeof requesterId === 'string' ? { requesterId } : {}),
    });
  }

  function example(map: Map<string, Example>, name: string): Example {
    const found = map.get(name);
    if (found === undefined) throw new Error(`mock fixtures: ${name} not loaded`);
    return found;
  }
  function post(name: string): PostExample {
    const found = posts.get(name);
    if (found === undefined) throw new Error(`mock fixtures: post ${name} not loaded`);
    return found;
  }
  function fixtureResponse(item: Example): Response {
    return json(item.httpStatus, structuredClone(item.body));
  }

  let jobs = new Map<string, Job>();
  // 요청자별로 이미 쓴 요청 키. 결정 195: 같은 요청자·같은 키는 내용과 관계없이 409.
  let usedKeys = new Set<string>();
  let counter = 0;

  function reset() {
    jobs = new Map();
    usedKeys = new Set();
    counter = 0;
  }

  // 계약 예시와 같은 요청자·같은 요청이면 예시의 thread_id를, 아니면 모의 ID를 준다.
  function newThreadId(requesterId: string, request: Record<string, unknown>): string {
    for (const item of posts.values()) {
      if (item.response.httpStatus !== 202 || item.requesterId !== requesterId || !sameRequest(item.request, request)) continue;
      const id = isRecord(item.response.body) ? item.response.body['thread_id'] : undefined;
      if (typeof id === 'string' && !jobs.has(id)) return id;
    }
    let id: string;
    do {
      counter += 1;
      id = `thread-mock-${String(counter).padStart(4, '0')}`;
    } while (jobs.has(id));
    return id;
  }

  function requester(request: Request): string | null {
    const value = request.headers.get(MOCK_HEADERS.requester)?.trim();
    return value ? value : null;
  }

  function unauthorized(): Response {
    return mockError(401, 'unauthorized', `${MOCK_HEADERS.requester} header is required by the mock server.`);
  }

  async function submit(request: Request): Promise<Response> {
    const requesterId = requester(request);
    if (requesterId === null) return unauthorized();

    const scenarioHeader = request.headers.get(MOCK_HEADERS.scenario);
    const scenario = scenarioHeader ?? DEFAULT_SCENARIO;
    if (scenario !== 'intake-unavailable' && !(SCENARIOS as string[]).includes(scenario)) {
      return mockError(400, 'invalid_request', `Unknown mock scenario: ${scenario}`);
    }

    let body: unknown;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return mockError(400, 'invalid_request', 'Request body must be JSON.');
    }
    if (!isRecord(body)) return mockError(400, 'invalid_request', 'Request body must be a JSON object.');
    // 실제 서버(backend/src/server/contracts.ts intakeText)처럼 세 값의 앞뒤 공백을 지운 값으로 검사·비교·저장한다.
    const intake: Record<string, string> = {};
    for (const field of INTAKE_FIELDS) {
      const value = body[field];
      const trimmed = typeof value === 'string' ? value.trim() : '';
      if (trimmed === '') {
        return field === 'drive_file_id'
          ? fixtureResponse(post('invalid-request').response)
          : mockError(400, 'invalid_request', `${field} is required.`);
      }
      intake[field] = trimmed;
    }

    // 저장되지 않은 접수는 202를 주지 않고, 요청 키도 쓰지 않는다.
    // 이 503 시나리오는 저장소 전체가 내려간 상황이라 키 중복 검사보다 먼저 답한다. 모의 서버의 선택일 뿐 계약 규칙은 아니다.
    if (scenario === 'intake-unavailable') return fixtureResponse(post('intake-unavailable').response);

    const usedKey = JSON.stringify([requesterId, intake['idempotency_key']]);
    if (usedKeys.has(usedKey)) return fixtureResponse(post('replay').response);

    const threadId = newThreadId(requesterId, intake);
    usedKeys.add(usedKey);
    jobs.set(threadId, { threadId, requesterId, steps: [...SCENARIO_STEPS[scenario as DossierScenario]], next: 0 });
    return json(202, { thread_id: threadId });
  }

  function dossier(request: Request, threadId: string): Response {
    const requesterId = requester(request);
    if (requesterId === null) return unauthorized();
    const job = jobs.get(threadId);
    if (job === undefined) return fixtureResponse(example(dossiers, 'not-found'));
    if (job.requesterId !== requesterId) return fixtureResponse(example(dossiers, 'forbidden'));

    const index = Math.min(job.next, job.steps.length - 1);
    job.next = index + 1;
    const step = job.steps[index];
    if (step === undefined) throw new Error('mock job has no steps');
    const item = example(dossiers, step);
    const body = rebindThread(structuredClone(item.body), job.threadId);
    return json(item.httpStatus, isRecord(body) ? { ...body, thread_id: job.threadId } : body);
  }

  // 모의 서버 전용: 보류(held) 상태를 이미 보여 준 작업을 관리자 승인 뒤 발행 완료로 넘긴다.
  function approve(threadId: string): Response {
    const job = jobs.get(threadId);
    if (job === undefined) return mockError(404, 'mock_job_not_found', 'No such mock job.');
    const shown = job.steps[job.next - 1];
    if (shown !== 'held' || job.next !== job.steps.length) {
      return mockError(409, 'mock_not_held', 'The job has not been shown as held yet.');
    }
    job.steps.push(APPROVED_STEP);
    return new Response(null, { status: 204 });
  }

  return {
    async handle(request) {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method.toUpperCase();

      if (path === '/v1/candidate/screen') {
        return method === 'POST' ? submit(request) : mockError(405, 'method_not_allowed', 'Use POST.');
      }
      const dossierMatch = /^\/v1\/candidate\/([^/]+)\/dossier$/.exec(path);
      if (dossierMatch) {
        if (method !== 'GET') return mockError(405, 'method_not_allowed', 'Use GET.');
        let threadId: string;
        try {
          threadId = decodeURIComponent(dossierMatch[1] ?? '');
        } catch {
          return fixtureResponse(example(dossiers, 'not-found'));
        }
        return dossier(request, threadId);
      }
      if (path === '/__mock/reset' && method === 'POST') {
        reset();
        return new Response(null, { status: 204 });
      }
      if (path === '/__mock/jobs' && method === 'GET') {
        return json(200, { count: jobs.size, threads: [...jobs.keys()] });
      }
      const approveMatch = /^\/__mock\/threads\/([^/]+)\/approve$/.exec(path);
      if (approveMatch && method === 'POST') {
        let threadId: string;
        try {
          threadId = decodeURIComponent(approveMatch[1] ?? '');
        } catch {
          return mockError(404, 'mock_job_not_found', 'No such mock job.');
        }
        return approve(threadId);
      }

      return mockError(404, 'route_not_found', 'No such mock route.');
    },
  };
}
