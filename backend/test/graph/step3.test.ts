import { describe, expect, it } from "vitest";
import { buildGraph } from "../../src/graph/build.js";
import type { Review } from "../../src/graph/types.js";
import { candidate01Facts, makeFakeDeps } from "./fixtures.js";


const above = async () => ({
    result: "above_band" as const,
    ruleId: "be-l2",
    policyVersion: "v1",
});

/** HR은 예외 조항(f-exception)을 볼 때까지 hold */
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

describe("3단계 재심의", () => {
    it("변형 A: 첫 재확인에서 예외 조항을 찾으면 1회 후 합의", async () => {
        const { deps, published } = makeFakeDeps({
            checkBand: above,
            draftReview: async (who, facts, _b, r) => reviewer(who, facts, r),
            recheck: async () => [
                {
                    id: "f-exception",
                    kind: "verified",
                    text: "직급 협의 허용 조항",
                    sources: [
                        {
                            docId: "policy-v1",
                            page: 3,
                            quote: "R-07",
                        },
                    ],
                },
            ],
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3a",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(out.reconciliationAttempts).toBe(1);
        expect(out.status).toBe("published");
        expect(
            out.finalDecision?.reasons.some((r) =>
                r.factIds.includes("f-exception"),
            ),
        ).toBe(true);
        expect(published).toHaveLength(1);
    });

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
        expect(out.conflictReasons.filter((c) => !c.resolved)).toHaveLength(1); // upsert라 한 번만 저장
    });

    it("재심의 라운드는 서류를 다시 추출하지 않아, 재확인으로 고친 같은 id의 사실이 유지된다", async () => {
        let extractCalls = 0;
        let bandCalls = 0;
        // HR은 희망 연봉(f-pay)이 검증된 사실이 될 때까지 hold
        const payVerified = (facts: { id: string; kind: string }[]) =>
            facts.some((f) => f.id === "f-pay" && f.kind === "verified");
        const { deps, published } = makeFakeDeps({
            extractFacts: async () => {
                extractCalls++;
                return candidate01Facts;
            },
            checkBand: async () => {
                bandCalls++;
                return {
                    result: "within_band",
                    ruleId: "be-l2",
                    policyVersion: "v1",
                };
            },
            draftReview: async (who, facts, _b, round) => {
                const verdict =
                    who === "tech" || payVerified(facts) ? "pass" : "hold";
                return {
                    reviewer: who,
                    round,
                    verdict,
                    reasons: [{ text: "근거", factIds: ["f-pay"] }],
                    openIssues: verdict === "hold" ? ["pay_unverified"] : [],
                };
            },
            recheck: async () => [
                {
                    id: "f-pay",
                    kind: "verified",
                    text: "희망 연봉 5,500만 원 (원천징수 확인)",
                    sources: [
                        {
                            docId: "payslip-01",
                            page: 1,
                            quote: "55,000,000 KRW",
                        },
                    ],
                },
            ],
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3c",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(extractCalls).toBe(1);
        expect(bandCalls).toBe(2); // 추출은 첫 진입 1회, 처우 조회는 라운드마다(R1-2)
        expect(out.resumeFacts.find((f) => f.id === "f-pay")?.kind).toBe(
            "verified",
        );
        expect(out.reconciliationAttempts).toBe(1);
        expect(out.status).toBe("published");
        expect(published).toHaveLength(1);
    });

    it("재확인으로 희망 연봉이 바뀌면 처우 판정도 최신 사실로 다시 조회한다", async () => {
        const amounts: (number | undefined)[] = [];
        const { deps } = makeFakeDeps({
            checkBand: async ({ amount }) => {
                amounts.push(amount);
                return amount !== undefined && amount > 60_000_000
                    ? {
                          result: "above_band",
                          ruleId: "be-l2",
                          policyVersion: "v1",
                      }
                    : {
                          result: "within_band",
                          ruleId: "be-l2",
                          policyVersion: "v1",
                      };
            },
            draftReview: async (who, facts, _b, round) => {
                const payVerified = facts.some(
                    (f) => f.id === "f-pay" && f.kind === "verified",
                );
                const verdict = who === "tech" || payVerified ? "pass" : "hold";
                return {
                    reviewer: who,
                    round,
                    verdict,
                    reasons: [{ text: "근거", factIds: ["f-pay"] }],
                    openIssues: verdict === "hold" ? ["pay_unverified"] : [],
                };
            },
            recheck: async () => [
                {
                    id: "f-pay",
                    kind: "verified",
                    text: "희망 연봉 6,500만 원 (원천징수 확인)",
                    sources: [
                        {
                            docId: "payslip-01",
                            page: 1,
                            quote: "희망 연봉 6,500만 원",
                        },
                    ],
                },
            ],
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3d",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(amounts).toEqual([55_000_000, 65_000_000]);
        expect(out.compensation?.result).toBe("above_band");
        expect(out.resumeFacts.find((f) => f.id === "f-band")?.text).toContain(
            "above_band",
        );
    });
});

describe("3단계 처우 조회 금액", () => {
    const cases: [string[], number | undefined][] = [
        [["55,000,000 KRW"], 55_000_000],
        [["5,500만 원"], 55_000_000],
        [["2026년 희망 연봉 65,000,000 KRW"], 65_000_000],
        [["1억 2,500만 원"], 125_000_000],
        [["5,500만 원", "55,000,000 KRW"], 55_000_000],
        [["6,000만~6,500만 원"], undefined],
        [["기본급 5,500만 원 + 상여금 500만 원"], undefined],
        [["월급 5,500,000 KRW"], undefined],
        [["65,000 USD"], undefined],
        [["55,00,000 KRW"], undefined],
        [["9,007,199,254,740,992 KRW"], undefined],
        [["55,000,000 KRW", "65,000,000 KRW"], undefined],
    ];

    it.each(cases)("%j를 원화 연봉으로 확인한다", async (quotes, expectedAmount) => {
        const amounts: (number | undefined)[] = [];
        const facts = candidate01Facts.map((fact) =>
            fact.id === "f-pay"
                ? {
                      ...fact,
                      sources: quotes.map((quote) => ({ docId: "resume-01", page: 2, quote })),
                  }
                : fact,
        );
        const { deps } = makeFakeDeps({
            extractFacts: async () => facts,
            checkBand: async ({ amount }) => {
                amounts.push(amount);
                return amount === undefined
                    ? { result: "unknown", reason: "amount_missing", policyVersion: "v1" }
                    : { result: "within_band", policyVersion: "v1" };
            },
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3-pay",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(amounts).toEqual([expectedAmount]);
        expect(out.compensation?.result).toBe(
            expectedAmount === undefined ? "unknown" : "within_band",
        );
        expect(out.resumeFacts.find((fact) => fact.id === "f-pay")?.sources.map(({ quote }) => quote))
            .toEqual(quotes);
    });
});

describe("3단계 도구 오류 재시도", () => {
    it("recheck가 한 번 실패해도 재시도로 끝내고 재심의 횟수는 그대로다", async () => {
        let recheckCalls = 0;
        const { deps, published } = makeFakeDeps({
            checkBand: above,
            draftReview: async (who, facts, _b, r) => reviewer(who, facts, r),
            recheck: async () => {
                recheckCalls++;
                if (recheckCalls === 1) throw new Error("transient"); // 첫 호출만 실패
                return [
                    {
                        id: "f-exception",
                        kind: "verified",
                        text: "직급 협의 허용 조항",
                        sources: [
                            { docId: "policy-v1", page: 3, quote: "R-07" },
                        ],
                    },
                ];
            },
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3r",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(recheckCalls).toBe(2);
        expect(out.reconciliationAttempts).toBe(1); // 실패 없는 변형 A와 같다
        expect(out.status).toBe("published");
        expect(published).toHaveLength(1);
    });
    it("checkBand가 한 번 실패해도 첫 라운드 횟수는 0이다", async () => {
        let bandCalls = 0;
        const { deps, published } = makeFakeDeps({
            checkBand: async () => {
                bandCalls++;
                if (bandCalls === 1) throw new Error("transient");
                return {
                    result: "within_band",
                    ruleId: "be-l2",
                    policyVersion: "v1",
                };
            },
        });
        const out = await buildGraph(deps).compile().invoke({
            caseId: "c3",
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        });

        expect(bandCalls).toBe(2);
        expect(out.reconciliationAttempts).toBe(0);
        expect(out.status).toBe("published");
        expect(published).toHaveLength(1);
    });
});
