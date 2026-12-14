import type { BandResult, Fact, Review, Pins } from "./types.js";

// 1 ~ 3단계는 전부 고정 응답, 4단계부터 reviewer만 실제 모델로 바꾼다.
export type Deps = {
    extractFacts: (driveFileId: string) => Promise<Fact[]>;
    checkBand: (input: {
        role: string;
        amount?: number;
        policyVersion: string;
    }) => Promise<BandResult>;
    // 심사 시작 시 역할별 프롬프트 숫자 버전을 고정한다.
    pinPrompts: () => Promise<Pins>;
    draftReview: (
        who: "tech" | "hr",
        facts: Fact[],
        band: BandResult | null,
        round: number,
        pins: Pins | null, // 고정한 프롬프트 버전
    ) => Promise<Review>;
    crossReview: (
        who: "tech" | "hr",
        mine: Review,
        other: Review,
        facts: Fact[],
        band: BandResult | null,
        pins: Pins | null,
    ) => Promise<{
        updated: Review;
        keptOrChanged: "kept" | "changed";
        becauseFactIds: string[];
        note: string;
    }>;
    recheck: (openTopics: string[], policyVersion: string) => Promise<Fact[]>; // 위원장이 다시 확인할 자료
    publish: (payload: {
        caseId: string;
        decision: unknown;
        questions: string[];
        key: string;
    }) => Promise<{ url: string }>;
};
