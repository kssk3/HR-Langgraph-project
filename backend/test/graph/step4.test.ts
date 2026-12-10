import { describe, expect, it } from "vitest";
import { buildGraph, type NodeObserver } from "../../src/graph/build.js";
import { toReview } from "../../src/prompts/toReview.js";
import { candidate01Facts, makeFakeDeps } from "./fixtures.js";

describe("4단계 출력 형식과 근거", () => {
    it("팩트에 없는 근거 id를 단 이유는 openIssues로 옮긴다", () => {
        const review = toReview(
            {
                verdict: "pass",
                reasons: [
                    { text: "페이지네이션 경험", factIds: ["f-pagination"] },
                    { text: "대규모 트래픽 경험", factIds: ["f-traffic"] }, // 없는 id
                ],
                openIssues: [],
            },
            "tech",
            0,
            candidate01Facts,
        );

        expect(review.reasons.map((r) => r.factIds)).toEqual([
            ["f-pagination"],
        ]);
        expect(review.openIssues).toHaveLength(1);
    });

    it("근거가 하나도 없는 pass/fail 판정은 openIssues에 남긴다", () => {
        const review = toReview(
            { verdict: "pass", reasons: [], openIssues: [] },
            "tech",
            0,
            candidate01Facts,
        );

        expect(review.reasons).toEqual([]);
        expect(review.openIssues).toHaveLength(1);
    });

    it("근거가 빠지면 판정이 같아도 합의하지 않고, 재확인 2회 후 needs_review로 끝난다", async () => {
        const { deps, published } = makeFakeDeps({
            // 두 검토 모두 pass지만, 기술 검토가 없는 근거를 댄다(모델 응답을 흉내 냄)
            draftReview: async (who, facts, _b, round) =>
                toReview(
                    {
                        verdict: "pass",
                        reasons: [
                            who === "tech"
                                ? {
                                      text: "대규모 트레픽 경험",
                                      factIds: ["f-traffic"],
                                  }
                                : { text: "처우 범위 안", factIds: ["f-band"] },
                        ],
                        openIssues: [],
                    },
                    who,
                    round,
                    facts,
                ),
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c4",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });
        expect(out.techReview?.openIssues.length).toBeGreaterThan(0);
        expect(out.reconciliationAttempts).toBe(2);
        expect(out.status).toBe("needs_review");
        expect(published).toHaveLength(0);
    });

    it("'근거 없는 판정' 표시는 면접 질문으로 쓰지 않아, 팩트가 부족하면 보류된다", async () => {
        const { deps, published } = makeFakeDeps({
            extractFacts: async () => [candidate01Facts[0]!], // 팩트 1개 (+ 처우 팩트 1개)
            // 기술 검토가 첫 라운드에만 근거 없이 pass, 이후에는 근거를 댄다
            draftReview: async (who, facts, _b, round) =>
                toReview(
                    {
                        verdict: "pass",
                        reasons:
                            who === "tech" && round === 0
                                ? []
                                : [{ text: "페이지네이션", factIds: ["f-pagination"] }],
                        openIssues: [],
                    },
                    who,
                    round,
                    facts,
                ),
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c5",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });
        expect(published).toHaveLength(0);
        expect(out.status).toBe("needs_review");
    });
});
