import type { Deps } from "./deps.js";
import type { S, U } from "./state.js";
import { GROUNDLESS_VERDICT_TOPIC, type Conflict } from "./types.js";
import { withRetry } from "./retry.js";

export const MAX_RECHECKS = 2;

// 주제 이름이 없는 불일치와, 질문 3개를 못 채운 합의를 나타내는 이견 주제.
const VERDICT_TOPIC = "verdict";
const QUESTIONS_TOPIC = "interview-questions";

export const mainSupervisor =
    (deps: Deps) =>
    async (s: S): Promise<U> => {
        // 첫 진입: 기준 버전만 정하고 지나간다.
        if (s.techReview === null)
            return {
                policyVersion: s.policyVersion || "v1",
                promptVersions:
                    s.promptVersions ??
                    (await withRetry(() => deps.pinPrompts())),
            };
        // 재심의 진입: 미해결 이견을 다시 확인할 자료를 가져온다. 여기서만 횟수를 올린다.
        const open = s.conflictReasons
            .filter((c) => !c.resolved)
            .map((c) => c.topic);
        const newFacts = await withRetry(() =>
            deps.recheck(open, s.policyVersion),
        );
        return {
            resumeFacts: newFacts,
            reconciliationAttempts: s.reconciliationAttempts + 1,
        };
    };

export const consensus = async (s: S): Promise<U> => {
    const t = s.techReview!;
    const h = s.hrReview!;
    // 빈 문자열·공백뿐인 주제는 버린다. 버리지 않으면 내용 없는 이견·질문이 생긴다.
    const openTopics = [
        ...new Set(
            [...t.openIssues, ...h.openIssues]
                .map((x) => x.trim())
                .filter((x) => x !== ""),
        ),
    ];
    // 판정이 같아도 검토자가 열린 항목을 남겼다면 합의가 아니다.
    // 판정 일치만으로는 그 항목이 해결됐다고 볼 수 없다.
    const agree =
        t.verdict === h.verdict &&
        t.verdict !== "hold" &&
        openTopics.length === 0;
    // 주제마다 이견을 하나씩 만든다. id를 주제로 정하면
    // 같은 주제는 덮어쓰고 다른 주제는 따로 남는다.
    const factIds = [
        ...new Set([...t.reasons, ...h.reasons].flatMap((r) => r.factIds)),
    ];
    const openConflicts = (topics: string[]): Conflict[] =>
        topics.map((topic) => ({
            id: `topic-${topic}`,
            topic,
            resolved: false,
            factIds,
        }));

    // 불일치 분기에서는 이전 이견을 닫지 않는다. 근거 없이 '해결됨'으로
    // 바뀌면 안 되고, 닫는 것은 두 심사가 같은 판정에 이르고 열린 항목이 없을 때뿐이다.
    // (질문을 3개 채우지 못해 합의로 인정하지 않는 경우도 이 조건은 충족한 것이다.)
    if (!agree) {
        return {
            isConsensus: false,
            conflictReasons: openConflicts(
                openTopics.length > 0 ? openTopics : [VERDICT_TOPIC],
            ),
        };
    }

    // 질문 3개: 근거 팩트 먼저, 모자라면 이전 라운드에서 열렸던 이견 주제로 채운다.
    // (합의 시점에는 두 검토에 열린 항목이 없으므로 기존 이견 주제만 남고,
    // 이 이견들은 아래 반환값에서 함께 닫힌다.)
    const knownFactIds = new Set(s.resumeFacts.map(({ id }) => id));
    const factQuestions = s.resumeFacts.slice(0, 3).map((fact) => ({
        text: `[${fact.id}] ${fact.text} - 구체적으로 설명해 주세요.`,
        evidenceIds: [fact.id],
    }));

    const conflictsByTopic = new Map<string, Set<string>>();
    for (const { topic, factIds } of s.conflictReasons) {
        if (
            [VERDICT_TOPIC, QUESTIONS_TOPIC, GROUNDLESS_VERDICT_TOPIC].includes(
                topic,
            )
        )
            continue;
        const evidenceIds = conflictsByTopic.get(topic) ?? new Set<string>();
        for (const id of factIds) {
            if (knownFactIds.has(id)) evidenceIds.add(id);
        }
        conflictsByTopic.set(topic, evidenceIds);
    }

    const topicQuestions = [...conflictsByTopic]
        .filter(([, evidenceIds]) => evidenceIds.size > 0)
        .map(([topic, evidenceIds]) => ({
            text: `[확인 필요] ${topic} - 구체적으로 설명해 주세요.`,
            evidenceIds: [...evidenceIds],
        }));
    const interviewQuestionsWithEvidence = [
        ...factQuestions,
        ...topicQuestions,
    ].slice(0, 3);
    const interviewQuestions = interviewQuestionsWithEvidence.map(
        ({ text }) => text,
    );

    const resolvedAll = s.conflictReasons.map((c) => ({
        ...c,
        resolved: true,
    }));

    // 질문을 3개 채울 수 없으면 합의로 인정하지 않는다. 서버 계약이 3개를 요구하고
    // 근거 없는 질문을 지어낼 수 없으므로, 열린 이견으로 남겨 재확인(한도 후 보류)으로 보낸다.
    if (interviewQuestions.length < 3) {
        return {
            isConsensus: false,
            conflictReasons: [
                ...resolvedAll,
                ...openConflicts([QUESTIONS_TOPIC]),
            ],
        };
    }

    return {
        isConsensus: true,
        conflictReasons: resolvedAll,
        finalDecision: {
            verdict: t.verdict as "pass" | "fail",
            reasons: [...t.reasons, ...h.reasons],
        },
        interviewQuestions,
        interviewQuestionsWithEvidence,
    };
};

export const routeAfterConsensus = (
    s: S,
): "publish" | "main_supervisor" | "hold" => {
    if (s.isConsensus) return "publish";
    if (s.reconciliationAttempts >= MAX_RECHECKS) return "hold";
    return "main_supervisor";
};

export const hold = async (_s: S): Promise<U> => ({
    status: "needs_review",
});

export const publish =
    (deps: Deps) =>
    async (s: S): Promise<U> => {
        const key = `${s.caseId}:${s.reconciliationAttempts}`; // thread 판정 버전 기반 발행 키
        const { url } = await deps.publish({
            caseId: s.caseId,
            decision: s.finalDecision,
            questions: s.interviewQuestions,
            key,
        });
        return { notionUrl: url, status: "published" };
    };
