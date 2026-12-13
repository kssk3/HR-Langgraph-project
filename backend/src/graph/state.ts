import { Annotation } from "@langchain/langgraph";
import type {
    BandResult,
    Conflict,
    Decision,
    Fact,
    PeerRound,
    Review,
} from "./types.js";
import type { Pins } from "./types.js";

// id가 같으면 덮어쓰고, 새 id면 추가한다.
// 같은 라운드를 다시 돌려도 두 번 쌓이지 않는다.
// 사실(resumeFacts) id 규칙: 같은 id는 같은 주장이고 나중 값이 이긴다.
// - recheck가 기존 주장을 바로잡을 때는 그 id를 그대로 쓴다(예: 희망 연봉은 "f-pay").
//   처우 조회(check_band)는 "f-pay"만 읽으므로, 새 id로 내면 처우가 예전 값으로 판정된다.
// - 서로 다른 id는 추출 시점에 출처끼리 내용이 엇갈릴 때만 쓴다. 그래야 두 주장과 출처가 모두 남는다.
const upsertBy =
    <T>(key: (x: T) => string) =>
    (prev: T[], next: T[]): T[] => {
        const map = new Map(prev.map((x) => [key(x), x]));
        for (const x of next) map.set(key(x), x);
        return [...map.values()];
    };

export const ScreeningState = Annotation.Root({
    caseId: Annotation<string>,
    driveFileId: Annotation<string>,
    role: Annotation<string>,
    policyVersion: Annotation<string>,
    // 심사 시작 시 고정 역할별 프롬프트 숫자 버전 (4A). 재심의도 이 값을 쓴다.
    promptVersions: Annotation<Pins | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),

    resumeFacts: Annotation<Fact[]>({
        reducer: upsertBy((f) => f.id),
        default: () => [],
    }),

    compensation: Annotation<BandResult | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),

    techReview: Annotation<Review | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),
    hrReview: Annotation<Review | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),
    peerRounds: Annotation<PeerRound[]>({
        reducer: upsertBy((r) => r.roundId),
        default: () => [],
    }),

    conflictReasons: Annotation<Conflict[]>({
        reducer: upsertBy((c) => c.id),
        default: () => [],
    }),
    reconciliationAttempts: Annotation<number>({
        reducer: (_, b) => b,
        default: () => 0,
    }),
    isConsensus: Annotation<boolean>({
        reducer: (_, b) => b,
        default: () => false,
    }),

    finalDecision: Annotation<Decision | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),
    interviewQuestions: Annotation<string[]>({
        reducer: (_, b) => b,
        default: () => [],
    }),
    interviewQuestionsWithEvidence: Annotation<
        { text: string; evidenceIds: string[] }[]
    >({
        reducer: (_, next) => next,
        default: () => [],
    }),
    status: Annotation<"running" | "published" | "needs_review" | "failed">({
        reducer: (_, b) => b,
        default: () => "running",
    }),
    notionUrl: Annotation<string | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),
});

export type S = typeof ScreeningState.State;
export type U = typeof ScreeningState.Update;
