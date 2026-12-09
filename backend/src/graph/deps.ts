import type { BandResult, Fact, Review } from "./types.js";

// 1 ~ 3단계는 전부 고정 응답, 4단계부터 reviewer만 실제 모델로 바꾼다.
export type Deps = {
    extractFacts: (driveFileId: string) => Promise<Fact[]>;
    checkBand: (input: {
        role: string;
        amount?: number;
        policyVersion: string;
    }) => Promise<BandResult>;
    draftReview: (
        who: "tech" | "hr",
        facts: Fact[],
        band: BandResult | null,
        round: number,
    ) => Promise<Review>;
    crossReview: (
        who: "tech" | "hr",
        mine: Review,
        other: Review,
        facts: Fact[],
    ) => Promise<{
        updated: Review;
        keptOrChanged: "kept" | "changed";
        becauseFactIds: string[];
        note: string;
    }>;
    recheck: (openTopics: string[], policyVersion: string) => Promise<Fact[]>; // 위원장이 다ㅏ시 확인할 자료
    publish: (payload: {
        caseId: string;
        decision: unknown;
        questions: string[];
        key: string;
    }) => Promise<{ url: string }>;
};
