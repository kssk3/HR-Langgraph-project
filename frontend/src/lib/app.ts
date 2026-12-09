// F6 브라우저 제어부: 제출, 자동 조회(폴링), 다시 확인, 새 심사. 화면 규칙은 screening.ts, 그리기는 view.ts.
// 주소에 ?thread=<접수 번호>를 남겨 새로고침해도 같은 건을 이어서 본다.
import { createApiClient, type ApiClient, type ScreenRequest } from './api.ts';
import { nextPoll, verdictOf, type PollPolicy, type Screen } from './screening.ts';
import { renderApp } from './view.ts';

export interface AppOptions {
  root: HTMLElement;
  baseUrl: string;
  policy: PollPolicy;
  fetch?: typeof fetch;
}

const DEFAULT_ROLE = 'backend_developer';
const REQUEST_STORE = 'hr-screening:request:';

function newIdempotencyKey(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `req-${day}-${hex}`;
}

// seed가 있으면 파일과 직무는 이어받고 요청 키만 새로 만든다(실패 뒤 '새 심사 시작').
function emptyDraft(seed?: ScreenRequest | null): ScreenRequest {
  return { drive_file_id: seed?.drive_file_id ?? '', role: seed?.role ?? DEFAULT_ROLE, idempotency_key: newIdempotencyKey() };
}

function loadRequest(threadId: string): ScreenRequest | null {
  try {
    const raw = sessionStorage.getItem(REQUEST_STORE + threadId);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ScreenRequest>;
    if (typeof v.drive_file_id === 'string' && typeof v.role === 'string' && typeof v.idempotency_key === 'string') {
      return { drive_file_id: v.drive_file_id, role: v.role, idempotency_key: v.idempotency_key };
    }
  } catch {
    // 저장소를 못 쓰면 요청 요약 없이 접수 번호만 보여 준다.
  }
  return null;
}

function saveRequest(threadId: string, request: ScreenRequest): void {
  try {
    sessionStorage.setItem(REQUEST_STORE + threadId, JSON.stringify(request));
  } catch {
    // 위와 같음
  }
}

function withoutTime(screen: Screen): Screen {
  if (screen.kind !== 'track') return screen;
  const { checkedAt: _time, ...rest } = screen;
  return rest;
}

function clock(): string {
  return new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function startApp(options: AppOptions): void {
  const { root, policy } = options;
  const client: ApiClient = createApiClient(options.fetch ? { baseUrl: options.baseUrl, fetch: options.fetch } : { baseUrl: options.baseUrl });
  let screen: Screen = { kind: 'form', draft: emptyDraft(), submitting: false, error: null };
  let lastHtml = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  // 새 심사·다른 건으로 바뀌면 늦게 도착한 이전 응답을 버린다.
  let generation = 0;
  let polls = 0;
  let failures = 0;
  // 탭이 숨겨져 있는 동안 멈춘 조회가 있으면 다시 보일 때 한 번 바로 확인한다.
  let pausedHidden = false;
  // 읽기 프로그램 알림은 다시 그리는 영역 밖 고정 요소에서, 결론 문장이 바뀔 때만 한다.
  const announcer = document.createElement('p');
  announcer.className = 'sr-only';
  announcer.setAttribute('role', 'status');
  root.after(announcer);
  let announced = '';

  function render(): void {
    // '마지막 확인' 시각은 비교에서 빼서 조회 결과가 같으면 화면을 건드리지 않는다.
    const html = renderApp(withoutTime(screen));
    const sentence = screen.kind === 'track' ? verdictOf(screen).sentence : '';
    if (sentence !== announced) {
      announced = sentence;
      announcer.textContent = sentence;
    }
    if (html !== lastHtml) paint(html);
    const checked = root.querySelector<HTMLElement>('[data-checked]');
    const text = screen.kind === 'track' && screen.checkedAt ? `마지막 확인 ${screen.checkedAt}` : '';
    if (checked && checked.textContent !== text) checked.textContent = text;
  }

  function paint(html: string): void {
    // 다시 그려도 펼친 접기와 키보드 위치를 그대로 둔다.
    const opened = new Set([...root.querySelectorAll<HTMLDetailsElement>('details[data-key]')].filter((x) => x.open).map((x) => x.dataset['key']));
    const active = document.activeElement instanceof HTMLElement && root.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = active?.id ? `#${active.id}` : active?.dataset['act'] ? `[data-act="${active.dataset['act']}"]` : active?.closest('details[data-key]') ? `details[data-key="${active.closest<HTMLElement>('details[data-key]')?.dataset['key']}"] > summary` : null;
    root.innerHTML = html;
    lastHtml = html;
    for (const d of root.querySelectorAll<HTMLDetailsElement>('details[data-key]')) if (opened.has(d.dataset['key'])) d.open = true;
    if (focusKey) root.querySelector<HTMLElement>(focusKey)?.focus({ preventScroll: true });
  }

  function stopPolling(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pausedHidden = false;
  }

  function schedule(delayMs: number): void {
    if (document.hidden) {
      pausedHidden = true;
      return;
    }
    timer = setTimeout(() => void poll(), delayMs);
  }

  async function poll(): Promise<void> {
    if (screen.kind !== 'track') return;
    stopPolling();
    const mine = ++generation;
    const threadId = screen.threadId;
    polls += 1;
    const result = await client.getDossier(threadId);
    if (mine !== generation || screen.kind !== 'track' || screen.threadId !== threadId) return;
    if (result.ok) {
      failures = 0;
      screen = { ...screen, dossier: result.data, problem: null, halted: false, checkedAt: clock() };
    } else if (result.error.kind === 'network' || result.error.kind === 'server') {
      failures += 1;
      screen = { ...screen, problem: result.error, halted: false, checkedAt: clock() };
    } else {
      screen = { ...screen, dossier: null, problem: result.error, halted: false, checkedAt: clock() };
    }
    const next = nextPoll(result, { polls, failures }, policy);
    if (next.action === 'poll') schedule(next.delayMs);
    else if (next.reason === 'limit') screen = { ...screen, halted: true };
    render();
  }

  function track(threadId: string, request: ScreenRequest | null): void {
    stopPolling();
    generation += 1;
    polls = 0;
    failures = 0;
    screen = { kind: 'track', threadId, request, dossier: null, problem: null, halted: false };
    render();
    void poll();
  }

  function showForm(focus: boolean, seed?: ScreenRequest | null): void {
    stopPolling();
    generation += 1;
    screen = { kind: 'form', draft: emptyDraft(seed), submitting: false, error: null };
    render();
    if (focus) root.querySelector<HTMLInputElement>('#f-file')?.focus();
  }

  function fromLocation(): void {
    const threadId = new URLSearchParams(location.search).get('thread');
    if (threadId) track(threadId, loadRequest(threadId));
    else showForm(false);
  }

  async function submit(form: HTMLFormElement): Promise<void> {
    if (screen.kind !== 'form' || screen.submitting) return;
    const value = (name: string): string => {
      const el = form.elements.namedItem(name);
      return el instanceof HTMLInputElement ? el.value : '';
    };
    const draft: ScreenRequest = { drive_file_id: value('drive_file_id'), role: value('role'), idempotency_key: value('idempotency_key') };
    const mine = ++generation;
    screen = { kind: 'form', draft, submitting: true, error: null };
    render();
    const result = await client.submitScreening(draft);
    if (mine !== generation) return;
    if (result.ok) {
      const threadId = result.data.thread_id;
      saveRequest(threadId, draft);
      history.pushState(null, '', `?thread=${encodeURIComponent(threadId)}`);
      track(threadId, draft);
      root.querySelector<HTMLElement>('[data-verdict] h2')?.focus();
      return;
    }
    screen = { kind: 'form', draft, submitting: false, error: result.error };
    render();
    const target = result.error.kind === 'conflict' ? '#f-key' : '#f-file';
    root.querySelector<HTMLInputElement>(target)?.focus();
  }

  root.addEventListener('submit', (event) => {
    const form = event.target;
    if (form instanceof HTMLFormElement && form.hasAttribute('data-form')) {
      event.preventDefault();
      void submit(form);
    }
  });

  root.addEventListener('click', (event) => {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-act]') : null;
    if (!el) return;
    switch (el.dataset['act']) {
      case 'restart': {
        const seed = screen.kind === 'track' ? screen.request : null;
        history.pushState(null, '', location.pathname);
        showForm(true, seed);
        break;
      }
      case 'retry':
      case 'recheck':
        polls = 0;
        void poll();
        break;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        pausedHidden = true;
      }
    } else if (pausedHidden && screen.kind === 'track') {
      pausedHidden = false;
      void poll();
    }
  });

  window.addEventListener('popstate', fromLocation);
  fromLocation();
}
