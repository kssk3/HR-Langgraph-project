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
