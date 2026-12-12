import { describe, expect, it } from "vitest";
import { buildGraph } from "../../src/graph/build";
import type { Review } from "../../src/graph/types.js";
import { makeFakeDeps } from "./fixtures";

const above = async () => ({
    result: "above_band" as const,
    ruleId: "be-12",
    policyVersion: "v1",
});

// HR은 예외 조항(f-exception)을 볼 때까지 hold
const reviewer = (
    who: "tech" | "hr",
    facts: { id: string }[],
    round: number,
): Review => {
    const hasException = facts.some((f) => f.id === "f-exception");
    const verdict = who === "tech" || hasException ? "pass" : "hold";
    return {
        reviewer: who,
        round,
        verdict,
        reasons: [
            {
                text: hasException ? "직급 협의 조항 적용" : "기술 요건 충족",
                factIds: hasException ? ["f-exception"] : ["f-pagination"],
            },
        ],
        openIssues: verdict === "hold" ? ["compensation_exception"] : [],
    };
};

it("변형 B: 끝내 못 찾으면 2회 후 needs_review, 카드 0건, 이견 1건", async () => {
    const { deps, published } = makeFakeDeps({
        checkBand: above,
        draftReview: async (who, facts, _b, r) => reviewer(who, facts, r),
        recheck: async () => [],
    });

    const out = await buildGraph(deps).compile().invoke({
        caseId: "c3b",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    });

    expect(out.reconciliationAttempts).toBe(2);
    expect(out.status).toBe("needs_review");
    expect(published).toHaveLength(0);
    expect(out.conflictReasons.filter((c) => !c.resolved)).toHaveLength(1); //upsert라 한 번만 저장
});
