import { Annotation } from "@langchain/langgraph";
import type {
    BandResult,
    Conflict,
    Decision,
    Fact,
    PeerRound,
    Review,
} from "./types.js";

// id가 같으면 덮어쓰고, 새 id면 추가한다.
// 같은 라운드를 다시 돌려도 두 번 쌓이지 않는다.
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
