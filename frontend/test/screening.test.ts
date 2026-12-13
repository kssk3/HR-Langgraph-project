// F6 화면 상태 규칙 단위 테스트. 공통 계약 예시(docs/contracts/http.v1.json)의 GET 응답을 그대로 넣는다.
//
// 행동 계약 (테스트보다 먼저 적음)
// Behavior
// - 조회 결과 하나를 "결론 한 문장 + 단계 ①접수 ②기술·HR 심사 ③결론 ④Notion 발행 + 지금 할 일 하나"로 바꾼다.
// - 자동 조회(폴링)는 끝난 상태(심사 실패, 발행 완료, 발행 실패)와 막힌 오류(403·404·형식 오류·모르는 상태)에서 멈추고,
//   일시 오류(네트워크·5xx)에서는 간격을 늘려 다시 묻는다.
// Guarantees
// - 지금 할 일(채운 버튼)은 상태마다 최대 1개. 기다리는 상태(접수, 심사 중, 발행 확인 중)에는 없다.
// - 바깥 링크는 http(s) 주소만 쓴다. 다른 형식이면 링크를 만들지 않는다.
// - 모르는 추천·변경·근거 코드는 지어내지 않고 원래 코드를 그대로 보여 준다.
// - 403 조회는 서버 문구와 관계없이 고정 한국어 문구를 쓴다(결정 195, F3 호출부가 보장).
// Does NOT guarantee
// - 문장 표현 그대로(테스트는 핵심 낱말만 확인), 요소 id, 단계 안 문단 순서.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
    createApiClient,
    type ApiError,
    type Dossier,
} from "../src/lib/api.ts";
import {
    changeLabel,
    isTerminal,
    kindLabel,
    nextPoll,
    primaryActionOf,
    recLabel,
    safeHttpUrl,
    stepsOf,
    verdictOf,
    type Screen,
} from "../src/lib/screening.ts";
import { renderApp } from "../src/lib/view.ts";

const contractsDir =
    process.env["CONTRACTS_DIR"] ??
    resolve(import.meta.dirname, "../../docs/contracts");
const http = JSON.parse(
    readFileSync(resolve(contractsDir, "http.v1.json"), "utf8"),
);
const THREAD = http.post.examples.accept.response.body.thread_id as string;
const REQUEST = http.post.examples.accept.request;

// F3 호출부를 거쳐 계약 예시를 Dossier로 만든다(런타임 검사 포함).
async function load(
    name: string,
): Promise<{ ok: true; dossier: Dossier } | { ok: false; error: ApiError }> {
    const example = http.get.examples[name];
    const client = createApiClient({
        baseUrl: "http://api.test",
        fetch: async () =>
            new Response(JSON.stringify(example.body), {
                status: example.httpStatus,
                headers: { "content-type": "application/json" },
            }),
    });
    const result = await client.getDossier(THREAD);
    return result.ok
        ? { ok: true, dossier: result.data }
        : { ok: false, error: result.error };
}

async function dossier(name: string): Promise<Dossier> {
    const r = await load(name);
    if (!r.ok) throw new Error(`${name} did not parse: ${r.error.message}`);
    return r.dossier;
}

function track(
    d: Dossier | null,
    problem: ApiError | null = null,
    halted = false,
): Screen {
    return {
        kind: "track",
        threadId: THREAD,
        request: REQUEST,
        dossier: d,
        problem,
        halted,
    };
}

const POLICY = { intervalMs: 1000, maxDelayMs: 8000, maxPolls: 50 };

test("every GET example in the contract is covered by these tests", () => {
    assert.deepEqual(Object.keys(http.get.examples).sort(), [
        "admin-approved-published",
        "completed-not-requested",
        "failed",
        "forbidden",
        "held",
        "not-found",
        "processing",
        "publication-failed",
        "publication-pending",
        "published",
        "queued",
    ]);
});

test("at the polling limit the last error is visible and only manual checking is offered", async () => {
    const problem: ApiError = {
        kind: "server",
        httpStatus: 503,
        code: null,
        message: "Service unavailable",
    };
    const queued = await dossier("queued");
    const retrying = renderApp(track(queued, problem));
    assert.match(retrying, /자동으로 다시 확인합니다/);

    for (const name of ["queued", "held"]) {
        const stopped = renderApp(track(await dossier(name), problem, true));
        assert.match(stopped, /Service unavailable/);
        assert.match(stopped, /자동 확인을 멈췄습니다/);
        assert.match(stopped, /data-act="retry"[^>]*>지금 다시 확인/);
        assert.doesNotMatch(
            stopped,
            /자동으로 다시 확인|이 단계가 자동으로 바뀝니다/,
        );
    }

    const stoppedWithoutError = renderApp(track(queued, null, true));
    assert.match(stoppedWithoutError, /자동 확인을 멈췄습니다/);
    assert.doesNotMatch(stoppedWithoutError, /자동으로 다시 확인/);
});

test("after the first dossier never arrives, the polling limit stops retry promises and the loading placeholder", () => {
    const problem: ApiError = {
        kind: "server",
        httpStatus: 503,
        code: null,
        message: "Service unavailable",
    };
    const retrying = track(null, problem);
    assert.match(verdictOf(retrying).sentence, /잠시 뒤 다시 확인/);
    assert.match(renderApp(retrying), /class="skeleton-block"/);

    const stopped = track(null, problem, true);
    assert.match(verdictOf(stopped).sentence, /자동 확인을 멈췄습니다/);
    const html = renderApp(stopped);
    assert.match(html, /Service unavailable/);
    assert.match(html, /data-act="retry"[^>]*>지금 다시 확인/);
    assert.doesNotMatch(html, /잠시 뒤 다시 확인|class="skeleton-block"/);
});

test("at the polling limit a pending publication keeps the decision and shows unconfirmed publication", async () => {
    const pending = await dossier("publication-pending");
    const active = renderApp(track(pending));
    assert.match(active, /Notion 발행을 확인하는 중/);
    assert.match(active, /class="spinner"/);

    const stopped = track(pending, null, true);
    const { sentence } = verdictOf(stopped);
    assert.match(sentence, /직급 검토 조건으로 면접 진행/);
    assert.match(sentence, /자동 확인을 멈췄습니다/);
    const html = renderApp(stopped);
    assert.match(html, /마지막 확인 때 Notion 발행 여부 미확인/);
    assert.match(html, /같은 발행 키로 한 번만 만듭니다/);
    assert.match(html, /data-act="retry"[^>]*>지금 다시 확인/);
    assert.doesNotMatch(html, /확인하는 중|발행 확인 중|class="spinner"/);

    const withoutDecision = track(
        { ...pending, finalDecision: null },
        null,
        true,
    );
    assert.match(
        verdictOf(withoutDecision).sentence,
        /서버가 결론을 보내지 않았습니다/,
    );
    assert.match(verdictOf(withoutDecision).sentence, /자동 확인을 멈췄습니다/);
});

test("queued: step 1 is current, nothing to press, polling continues", async () => {
    const d = await dossier("queued");
    const steps = stepsOf(d);
    assert.deepEqual(
        steps.map((s) => s.state),
        ["current", "todo", "todo", "todo"],
    );
    assert.equal(primaryActionOf(track(d)), null);
    assert.equal(verdictOf(track(d)).phase.tone, "wait");
    assert.deepEqual(
        nextPoll({ ok: true, data: d }, { polls: 1, failures: 0 }, POLICY),
        { action: "poll", delayMs: 1000 },
    );
});

test("processing: step 2 is current and the sentence names the round and the disagreement", async () => {
    const d = await dossier("processing");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "current", "todo", "todo"],
    );
    const v = verdictOf(track(d));
    assert.match(v.sentence, /라운드 1/);
    assert.match(v.sentence, /의견이 달라/);
    assert.equal(primaryActionOf(track(d)), null);
    assert.equal(isTerminal(d), false);
});

test("held: step 3 asks for the admin decision and the one action opens the approval card", async () => {
    const d = await dossier("held");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "current", "todo"],
    );
    const v = verdictOf(track(d));
    assert.equal(v.phase.tone, "action");
    assert.match(v.sentence, /관리자 결정/);
    assert.deepEqual(primaryActionOf(track(d)), {
        kind: "open-approval",
        label: "Notion 승인 카드 열기",
        href: d.adminReview?.card.url,
    });
    assert.equal(
        isTerminal(d),
        false,
        "needs_review keeps polling until the admin decides",
    );
    const step2 = stepsOf(d)[1];
    assert.match(step2?.note ?? "", /재심의 2회/);
    assert.match(step2?.note ?? "", /합의 못함/);
});

test("admin approved and published: conclusion says admin approval and the action opens the result", async () => {
    const d = await dossier("admin-approved-published");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "done", "done"],
    );
    const v = verdictOf(track(d));
    assert.equal(v.phase.tone, "done");
    assert.match(v.sentence, /관리자 승인으로 면접 진행/);
    assert.match(v.sentence, /발행/);
    assert.match(stepsOf(d)[2]?.note ?? "", /관리자 승인/);
    assert.deepEqual(primaryActionOf(track(d)), {
        kind: "open-result",
        label: "Notion 결과 열기",
        href: d.publication.url,
    });
    assert.equal(isTerminal(d), true);
    assert.deepEqual(
        nextPoll({ ok: true, data: d }, { polls: 3, failures: 0 }, POLICY),
        { action: "stop", reason: "terminal" },
    );
});

test("publication pending: step 4 is current, nothing to press, polling continues", async () => {
    const d = await dossier("publication-pending");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "done", "current"],
    );
    assert.match(stepsOf(d)[2]?.note ?? "", /합의/);
    assert.match(verdictOf(track(d)).sentence, /직급 검토 조건으로 면접 진행/);
    assert.equal(primaryActionOf(track(d)), null);
    assert.equal(
        nextPoll({ ok: true, data: d }, { polls: 3, failures: 0 }, POLICY)
            .action,
        "poll",
    );
});

test("published by consensus: the one action opens the Notion result", async () => {
    const d = await dossier("published");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "done", "done"],
    );
    assert.equal(primaryActionOf(track(d))?.kind, "open-result");
    assert.match(stepsOf(d)[1]?.note ?? "", /합의함/);
});

test("publication failed: the conclusion stays and the one action re-checks publication", async () => {
    const d = await dossier("publication-failed");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "done", "error"],
    );
    const v = verdictOf(track(d));
    assert.equal(v.phase.tone, "error");
    assert.match(v.sentence, /직급 검토 조건으로 면접 진행/);
    assert.match(v.sentence, /발행.*못/);
    assert.deepEqual(primaryActionOf(track(d)), {
        kind: "recheck",
        label: "발행 상태 다시 확인",
    });
    assert.equal(isTerminal(d), true);
});

test("failed: step 2 shows the error and the one action starts a new screening", async () => {
    const d = await dossier("failed");
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "error", "todo", "todo"],
    );
    assert.equal(verdictOf(track(d)).phase.tone, "error");
    assert.equal(primaryActionOf(track(d))?.kind, "restart");
    assert.deepEqual(
        nextPoll({ ok: true, data: d }, { polls: 2, failures: 0 }, POLICY),
        { action: "stop", reason: "terminal" },
    );
});

test("403 stops polling and shows the fixed Korean message", async () => {
    const r = await load("forbidden");
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.deepEqual(
        nextPoll(
            { ok: false, error: r.error },
            { polls: 1, failures: 0 },
            POLICY,
        ),
        { action: "stop", reason: "blocked" },
    );
    const v = verdictOf(track(null, r.error));
    assert.equal(v.sentence, "이 심사 결과를 조회할 권한이 없습니다.");
    assert.equal(primaryActionOf(track(null, r.error))?.kind, "restart");
});

test("404 stops polling and says the thread was not found", async () => {
    const r = await load("not-found");
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.equal(r.error.kind, "not_found");
    assert.equal(
        nextPoll(
            { ok: false, error: r.error },
            { polls: 1, failures: 0 },
            POLICY,
        ).action,
        "stop",
    );
    assert.match(verdictOf(track(null, r.error)).sentence, /찾지 못/);
});

test("unknown dossier status is shown as received, not guessed", () => {
    const error: ApiError = {
        kind: "unsupported_status",
        httpStatus: 200,
        code: null,
        message: "x",
        receivedStatus: "archived",
    };
    assert.equal(
        nextPoll({ ok: false, error }, { polls: 1, failures: 0 }, POLICY)
            .action,
        "stop",
    );
    assert.match(verdictOf(track(null, error)).sentence, /"archived"/);
});

test('network and 5xx errors back off and retry, capped, and offer "check now" when nothing else is to do', async () => {
    const network: ApiError = {
        kind: "network",
        httpStatus: null,
        code: null,
        message: "Failed to fetch",
    };
    const server: ApiError = {
        kind: "server",
        httpStatus: 502,
        code: null,
        message: "bad gateway",
    };
    assert.deepEqual(
        nextPoll(
            { ok: false, error: network },
            { polls: 1, failures: 1 },
            POLICY,
        ),
        { action: "poll", delayMs: 2000 },
    );
    assert.deepEqual(
        nextPoll(
            { ok: false, error: server },
            { polls: 1, failures: 2 },
            POLICY,
        ),
        { action: "poll", delayMs: 4000 },
    );
    assert.deepEqual(
        nextPoll(
            { ok: false, error: server },
            { polls: 1, failures: 9 },
            POLICY,
        ),
        { action: "poll", delayMs: 8000 },
    );
    const d = await dossier("processing");
    assert.equal(primaryActionOf(track(d, network))?.kind, "retry-now");
    assert.equal(primaryActionOf(track(null, network))?.kind, "retry-now");
    // 기다리는 상태가 아니면 원래 할 일이 우선한다.
    const held = await dossier("held");
    assert.equal(primaryActionOf(track(held, network))?.kind, "open-approval");
});

test('polling stops after the poll limit and then offers "check now"', async () => {
    const d = await dossier("publication-pending");
    assert.deepEqual(
        nextPoll({ ok: true, data: d }, { polls: 50, failures: 0 }, POLICY),
        { action: "stop", reason: "limit" },
    );
    assert.equal(primaryActionOf(track(d, null, true))?.kind, "retry-now");
});

test("links are only made from http(s) addresses", async () => {
    assert.equal(
        safeHttpUrl("https://notion.example/a"),
        "https://notion.example/a",
    );
    assert.equal(safeHttpUrl("javascript:alert(1)"), null);
    assert.equal(safeHttpUrl("not a url"), null);
    assert.equal(safeHttpUrl(null), null);
    const d = await dossier("published");
    const bad: Dossier = {
        ...d,
        publication: { ...d.publication, url: "javascript:alert(1)" },
    };
    assert.equal(primaryActionOf(track(bad)), null);
    assert.doesNotMatch(renderApp(track(bad)), /javascript:/);
});

test("completed-not-requested: the conclusion stands, no publication was requested, polling stops at once", async () => {
    const d = await dossier("completed-not-requested");
    assert.equal(d.status, "completed");
    assert.equal(d.publication.status, "not_requested");
    assert.equal(isTerminal(d), true);
    assert.deepEqual(
        nextPoll({ ok: true, data: d }, { polls: 1, failures: 0 }, POLICY),
        { action: "stop", reason: "terminal" },
    );
    assert.deepEqual(
        stepsOf(d).map((s) => s.state),
        ["done", "done", "done", "done"],
    );
    assert.equal(stepsOf(d)[3]?.note, "발행 요청 없음");
    const v = verdictOf(track(d));
    assert.equal(v.phase.text, "발행 요청 없음");
    assert.equal(
        v.sentence,
        "결론은 ‘면접 진행’이며 Notion 발행은 요청하지 않았습니다.",
    );
    assert.doesNotMatch(v.sentence, /준비/);
    assert.equal(primaryActionOf(track(d)), null);
    const html = renderApp(track(d));
    assert.match(html, /Notion 발행을 요청하지 않아 결과 링크가 없습니다/);
    assert.doesNotMatch(
        html,
        /결과 주소 형식이 올바르지 않아|발행을 준비하는 중|btn-primary/,
    );
});

test("held keeps polling and publication-pending keeps checking even though neither is published", async () => {
    for (const name of ["held", "publication-pending"]) {
        const d = await dossier(name);
        assert.equal(isTerminal(d), false, name);
        assert.equal(
            nextPoll({ ok: true, data: d }, { polls: 1, failures: 0 }, POLICY)
                .action,
            "poll",
            name,
        );
    }
});

test("unknown codes are shown as they are, known ones in Korean", () => {
    assert.equal(recLabel("advance_to_interview"), "면접 진행");
    assert.equal(recLabel("brand_new_code"), "brand_new_code");
    assert.equal(changeLabel("revised"), "의견 바꿈");
    assert.equal(changeLabel("mystery"), "mystery");
    assert.equal(kindLabel("policy_clause"), "규정 조항");
    assert.equal(kindLabel("other_kind"), "other_kind");
});

test("rendered screen: verdict comes before the steps, at most one primary button, text is escaped", async () => {
    for (const name of [
        "queued",
        "processing",
        "held",
        "admin-approved-published",
        "completed-not-requested",
        "publication-pending",
        "published",
        "publication-failed",
        "failed",
    ]) {
        const d = await dossier(name);
        const html = renderApp(track(d));
        const primaries = html.match(/btn-primary/g) ?? [];
        const expected = primaryActionOf(track(d)) ? 1 : 0;
        assert.equal(primaries.length, expected, `${name}: primary buttons`);
        const verdictAt = html.indexOf("data-verdict");
        const stepsAt = html.indexOf("data-steps");
        assert.ok(
            verdictAt > 0 && stepsAt > verdictAt,
            `${name}: verdict before steps`,
        );
    }
    const d = await dossier("processing");
    const hostile: Dossier = {
        ...d,
        conflictReasons: [
            {
                id: "c",
                reason: "<img src=x onerror=alert(1)>",
                resolved: false,
                evidenceIds: [],
            },
        ],
    };
    const html = renderApp(track(hostile));
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
});

test("form: one primary submit; a 409 marks only the key field and explains a new key makes a new screening", () => {
    const conflict: ApiError = {
        kind: "conflict",
        httpStatus: 409,
        code: "idempotency_conflict",
        message: "이미 사용한 요청 키입니다.",
    };
    const html = renderApp({
        kind: "form",
        draft: REQUEST,
        submitting: false,
        error: conflict,
    });
    assert.equal((html.match(/btn-primary/g) ?? []).length, 1);
    assert.equal((html.match(/aria-invalid="true"/g) ?? []).length, 1);
    assert.match(html, /id="f-key"[^>]*aria-invalid="true"/);
    assert.match(html, /새 키를 넣으면 새 심사로 접수됩니다/);
    const busy = renderApp({
        kind: "form",
        draft: REQUEST,
        submitting: true,
        error: null,
    });
    assert.match(busy, /보내는 중/);
    assert.match(busy, /disabled/);
});

test("form: 400 and 503 show one alert, keep the input, and only the transient 503 suggests resending", () => {
    const bad: ApiError = {
        kind: "invalid_request",
        httpStatus: 400,
        code: "invalid_request",
        message: "요청 형식이 맞지 않습니다.",
    };
    const down: ApiError = {
        kind: "server",
        httpStatus: 503,
        code: "unavailable",
        message: "잠시 서버를 쓸 수 없습니다.",
    };
    for (const [error, transient] of [
        [bad, false],
        [down, true],
    ] as const) {
        const html = renderApp({
            kind: "form",
            draft: REQUEST,
            submitting: false,
            error,
        });
        assert.equal((html.match(/role="alert"/g) ?? []).length, 1);
        assert.equal((html.match(/btn-primary/g) ?? []).length, 1);
        assert.match(html, new RegExp(`value="${REQUEST.drive_file_id}"`));
        assert.match(html, new RegExp(`value="${REQUEST.idempotency_key}"`));
        assert.equal(/잠시 뒤 다시 보내 주세요/.test(html), transient);
        assert.doesNotMatch(html, /aria-invalid/);
    }
});

test("view: verdict heading has a stable id and no live region; folded steps keep headings out of the toggle", async () => {
    const d = await dossier("published");
    const html = renderApp({ ...track(d), checkedAt: "12:00:00" } as Screen);
    assert.match(html, /<h2 id="verdict-title" tabindex="-1">/);
    assert.doesNotMatch(html, /aria-live/);
    assert.match(html, /data-checked>마지막 확인 12:00:00</);
    const summaries = html.match(/<summary[^>]*>.*?<\/summary>/g) ?? [];
    assert.ok(summaries.length > 0);
    for (const s of summaries) assert.doesNotMatch(s, /<h\d/);
});

test("판정 완료 뒤 발행 확인을 기다리다가 동일한 기록이 발행되면 조회를 멈춘다", async () => {
    const dossierWhileWaiting = await dossier("publication-pending");
    const dossierAfterWriter = await dossier("published");
    const count = { polls: 1, failures: 0 };
    const policy = { maxPolls: 10, intervalMs: 1000, maxDelayMs: 4000 };

    assert.deepEqual(
        nextPoll(
            {
                ok: true,
                data: dossierWhileWaiting,
            },
            count,
            policy,
        ),
        {
            action: "poll",
            delayMs: 1000,
        },
    );

    assert.deepEqual(
        nextPoll(
            {
                ok: true,
                data: dossierAfterWriter,
            },
            count,
            policy,
        ),
        {
            action: "stop",
            reason: "terminal",
        },
    );
});
