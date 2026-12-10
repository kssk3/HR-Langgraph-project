import type { Deps } from "../../src/graph/deps.js";
import type { Fact, Review } from "../../src/graph/types.js";

export const candidate01Facts: Fact[] = [
    {
        id: "f-pagination",
        kind: "verified",
        text: "API 페이지네이션 구현",
        sources: [{ docId: "resume-01", page: 1, quote: "API pagination" }],
    },
    {
        id: "f-years",
        kind: "verified",
        text: "백엔드 경력 4년",
        sources: [{ docId: "resume-01", page: 1, quote: "4 years" }],
    },
    {
        id: "f-pay",
        kind: "claim",
        text: "희망 연봉 5,500만 원",
        sources: [{ docId: "resume-01", page: 2, quote: "55,000,000 KRW" }],
    },
];

const pass = (who: "tech" | "hr", round: number): Review => ({
    reviewer: who,
    round,
    verdict: "pass",
    reasons: [{ text: "요건 충족", factIds: ["f-pagination", "f-years"] }],
    openIssues: [],
});

export function makeFakeDeps(over: Partial<Deps> = {}) {
    const published: unknown[] = [];
    const deps: Deps = {
        extractFacts: async () => candidate01Facts,
        pinPrompts: async () => ({ tech: 1, hr: 1 }),
        checkBand: async () => ({
            result: "within_band",
            ruleId: "be-l2",
            policyVersion: "v1",
        }),
        draftReview: async (who, _f, _b, round) => pass(who, round),
        crossReview: async (_who, mine) => ({
            updated: mine,
            keptOrChanged: "kept",
            becauseFactIds: [],
            note: "동의",
        }),
        recheck: async () => [],
        publish: async (p) => {
            published.push(p);
            return { url: "https://notion.test/fake-page" };
        },
        ...over,
    };
    return { deps, published };
}
