export type Source = { docId: string; page: number; quote: string };

export type Fact = {
    id: string;
    kind: "claim" | "verified" | "compensation";
    text: string;
    sources: Source[];
};

export type BandResult = {
    result: "within_band" | "above_band" | "below_band" | "unknown";
    ruleId?: string;
    policyVersion?: string;
    reason?: "amount_missing" | "policy_unavailable" | "level_unresolved";
};

export type Review = {
    reviewer: "tech" | "hr";
    round: number;
    verdict: "pass" | "fail" | "hold";
    reasons: { text: string; factIds: string[] }[];
    openIssues: string[];
};

export type PeerRound = {
    roundId: string; // 예: "r0-tech"
    reviewer: "tech" | "hr";
    keptOrChanged: "kept" | "changed";
    becauseFactIds: string[];
    note: string;
    review?: Review;
    conflictId?: string | null;
};

export type Conflict = {
    id: string;
    topic: string;
    resolved: boolean;
    factIds: string[];
};

export type Decision = {
    verdict: "pass" | "fail";
    reasons: { text: string; factIds: string[] }[];
};

// 근거가 하나도 남지 않은 pass/fail 판정에 붙이는 열린 항목. 이견 주제가 되지만 면접 질문으로는 쓰지 않는다.
export const GROUNDLESS_VERDICT_TOPIC = "확인 필요: 근거 없는 판정";

export type Role = "tech" | "hr";

export type Pins = Record<Role, number>;
