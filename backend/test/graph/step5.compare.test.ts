import { expect, it, vi } from "vitest";
import { StateGraph, START, END } from "@langchain/langgraph";
import { buildGraph } from "../../src/graph/build";
import type { Deps } from "../../src/graph/deps.js";
import {
    consensus,
    hold,
    mainSupervisor,
    publish,
} from "../../src/graph/nodes.js";
import { ScreeningState } from "../../src/graph/state.js";
import { buildPeerReview } from "../../src/graph/subgraphs/peer.js";
import { buildVerification } from "../../src/graph/subgraphs/verification.js";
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

function buildIndependent(deps: Deps) {
    return new StateGraph(ScreeningState)
        .addNode("main_supervisor", mainSupervisor(deps))
        .addNode("verification", buildVerification(deps))
        .addNode("drafts", buildPeerReview(deps, { crossReview: false }))
        .addNode("consensus", consensus)
        .addNode("publish", publish(deps))
        .addNode("hold", hold)
        .addEdge(START, "main_supervisor")
        .addEdge("main_supervisor", "verification")
        .addEdge("verification", "drafts")
        .addEdge("drafts", "consensus")
        .addConditionalEdges("consensus", (state) =>
            state.isConsensus ? "publish" : "hold",
        )
        .addEdge("publish", END)
        .addEdge("hold", END)
        .compile();
}

function makeComparisonDeps(recheckFacts: Deps["recheck"] = async () => []) {
    const draftReview = vi.fn<Deps["draftReview"]>(
        async (who, facts, _band, round) => reviewer(who, facts, round),
    );
    const recheck = vi.fn(recheckFacts);
    const fixture = makeFakeDeps({ checkBand: above, draftReview, recheck });
    return { ...fixture, draftReview, recheck };
}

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

it("c3b: 독립 평가는 첫 합의에서 보류하고 협업은 두 번 재심의한다", async () => {
    // 같은 입력으로 기술 HR 초안을 얻고 합의 판단을 한 번 실행한다.
    // 실제 호출 횟수와 보류 결과를 확인한다.
    const input = {
        caseId: "c3b",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };

    const independent = makeComparisonDeps();
    const peer = makeComparisonDeps();

    const once = await buildIndependent(independent.deps).invoke(input);
    const afterPeer = await buildGraph(peer.deps).compile().invoke(input);

    expect(
        independent.draftReview.mock.calls.map(([who, , , round]) => [
            who,
            round,
        ]),
    ).toEqual([
        ["tech", 0],
        ["hr", 0],
    ]);

    expect(peer.draftReview.mock.calls.slice(0, 2)).toEqual(
        independent.draftReview.mock.calls,
    );

    const initialDrafts = (fixture: ReturnType<typeof makeComparisonDeps>) =>
        Promise.all(
            fixture.draftReview.mock.results
                .slice(0, 2)
                .map(({ value }) => value),
        );

    expect(await initialDrafts(peer)).toEqual(await initialDrafts(independent));

    expect(peer.draftReview).toHaveBeenCalledTimes(6);
    expect(independent.recheck).not.toHaveBeenCalled();
    expect(peer.recheck).toHaveBeenCalledTimes(2);
    expect(once.reconciliationAttempts).toBe(0);
    expect(afterPeer.reconciliationAttempts).toBe(2);
    expect(once.peerRounds).toHaveLength(0);
    expect(afterPeer.peerRounds).toHaveLength(6);

    for (const out of [once, afterPeer]) {
        expect(out.status).toBe("needs_review");
        expect(out.finalDecision).toBeNull();
        expect(
            out.conflictReasons
                .filter((conflict) => !conflict.resolved)
                .map(({ topic }) => topic),
        ).toEqual(["compensation_exception"]);
        expect(independent.published).toHaveLength(0);
        expect(peer.published).toHaveLength(0);
    }
});

it("c3a: 첫 재심의에서 예외 조항을 얻으면 협업 경로는 합의한다", async () => {
    const input = {
        caseId: "c3a",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };
    const independent = makeComparisonDeps();
    const peer = makeComparisonDeps(async () => [
        {
            id: "f-exception",
            kind: "compensation",
            text: "직급 협의 가능",
            sources: [{ docId: "policy-v1", page: 1, quote: "직급 협의 허용" }],
        },
    ]);

    const once = await buildIndependent(independent.deps).invoke(input);
    const afterPeer = await buildGraph(peer.deps).compile().invoke(input);

    expect(once.status).toBe("needs_review");
    expect(independent.published).toHaveLength(0);
    expect(peer.draftReview.mock.calls.slice(0, 2)).toEqual(
        independent.draftReview.mock.calls,
    );
    expect(peer.recheck).toHaveBeenCalledExactlyOnceWith(
        ["compensation_exception"],
        "v1",
    );
    expect(afterPeer.reconciliationAttempts).toBe(1);
    expect(afterPeer.hrReview).toMatchObject({ round: 1, verdict: "pass" });
    expect(afterPeer.finalDecision).toMatchObject({ verdict: "pass" });
    expect(
        afterPeer.finalDecision?.reasons.flatMap(({ factIds }) => factIds),
    ).toContain("f-exception");
    expect(afterPeer.conflictReasons).toMatchObject([
        { topic: "compensation_exception", resolved: true },
    ]);
    expect(afterPeer.interviewQuestions).toHaveLength(3);
    expect(afterPeer.status).toBe("published");
    expect(peer.published).toHaveLength(1);
});

it("첫 심사에서 합의하면 두 경로 모두 재심의 없이 발행한다.", async () => {
    const input = {
        caseId: "first-pass-consensus",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };
    const independent = makeFakeDeps();
    const peer = makeFakeDeps();

    const independentResult = await buildIndependent(independent.deps).invoke(
        input,
    );
    const peerResult = await buildGraph(peer.deps).compile().invoke(input);

    expect(independentResult.peerRounds).toHaveLength(0);
    expect(peerResult.peerRounds.map(({ roundId }) => roundId)).toEqual([
        "r0-tech",
        "r0-hr",
    ]);

    for (const result of [independentResult, peerResult]) {
        expect(result.reconciliationAttempts).toBe(0);
        expect(result.status).toBe("published");
        expect(result.interviewQuestions).toHaveLength(3);
        expect(result.interviewQuestionsWithEvidence.map(({ text }) => text))
            .toEqual(result.interviewQuestions);
        const knownIds = new Set(result.resumeFacts.map(({ id }) => id));
        for (const { evidenceIds } of result.interviewQuestionsWithEvidence) {
            expect(evidenceIds.length).toBeGreaterThan(0);
            expect(evidenceIds.every((id) => knownIds.has(id))).toBe(true);
        }
    }

    expect(independent.published).toHaveLength(1);
    expect(peer.published).toHaveLength(1);
});

it("첫 평가: 기술 통과와 밴드 초과를 함께 남긴다", async () => {
    const input = {
        caseId: "above-band-first-review",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };
    const independent = makeComparisonDeps();
    const peer = makeComparisonDeps();
    const readIndependent = vi.spyOn(independent.deps, "extractFacts");
    const readPeer = vi.spyOn(peer.deps, "extractFacts");

    const first = await buildIndependent(independent.deps).invoke(input);

    await buildGraph(peer.deps).compile().invoke(input);

    expect(readIndependent).toHaveBeenCalledExactlyOnceWith(input.driveFileId);
    expect(readPeer).toHaveBeenCalledExactlyOnceWith(input.driveFileId);

    expect(first.techReview?.verdict).toBe("pass");
    expect(first.hrReview?.openIssues).toContain("compensation_exception");
    expect(first.compensation?.result).toBe("above_band");
    expect(first.conflictReasons).toContainEqual(
        expect.objectContaining({
            topic: "compensation_exception",
            resolved: false,
        }),
    );

    expect(peer.draftReview.mock.calls.slice(0, 2)).toEqual(
        independent.draftReview.mock.calls,
    );

    expect(peer.recheck).toHaveBeenNthCalledWith(
        1,
        ["compensation_exception"],
        "v1",
    );
});

it("서류 불일치: 두 출처를 남기고 확인할 때까지 보류한다", async () => {
    const disputed = {
        id: "f-project-period",
        kind: "claim" as const,
        text: "같은 프로젝트의 참여 기간이 서로 다름",
        sources: [
            {
                docId: "resume-synthetic",
                page: 1,
                quote: "3개월 참여",
            },
            {
                docId: "portfolio-synthetic",
                page: 2,
                quote: "9개월 참여",
            },
        ],
    };

    const draftReview: Deps["draftReview"] = async (
        who,
        _facts,
        _band,
        round,
    ) => ({
        reviewer: who,
        round,
        verdict: "hold",
        reasons: [
            { text: "문서의 참여 기간이 서로 다름", factIds: [disputed.id] },
        ],
        openIssues: ["project_period_mismatch"],
    });
    const overrides = { extractFacts: async () => [disputed], draftReview };
    const independent = makeFakeDeps(overrides);
    const peer = makeFakeDeps(overrides);
    const input = {
        caseId: "period-mismatch",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };
    const first = await buildIndependent(independent.deps).invoke(input);
    const revised = await buildGraph(peer.deps).compile().invoke(input);

    for (const output of [first, revised]) {
        expect(
            output.resumeFacts.find(({ id }) => id === disputed.id)?.sources,
        ).toEqual(disputed.sources);
        expect(output.conflictReasons).toEqual([
            expect.objectContaining({
                topic: "project_period_mismatch",
                factIds: [disputed.id],
                resolved: false,
            }),
        ]);
        expect(independent.published).toHaveLength(0);
        expect(peer.published).toHaveLength(0);
    }
});

it.each(["amount_missing", "policy_unavailable"] as const)(
    "처우를 확인할 수 없으면 %s를 남기고 밴드 초과로 처리하지 않는다.",
    async (reason) => {
        const checkBand = vi.fn<Deps["checkBand"]>(async () => ({
            result: "unknown",
            reason,
        }));

        const base = makeFakeDeps();
        const overrides: Partial<Deps> = { checkBand };
        if (reason === "amount_missing") {
            overrides.extractFacts = async (fileId) =>
                (await base.deps.extractFacts(fileId)).filter(
                    ({ id }) => id !== "f-pay",
                );
        }

        const independent = makeFakeDeps(overrides);
        const peer = makeFakeDeps(overrides);
        const input = {
            caseId: reason,
            driveFileId: "d",
            role: "backend",
            policyVersion: "v1",
        };

        const first = await buildIndependent(independent.deps).invoke(input);
        const revised = await buildGraph(peer.deps).compile().invoke(input);

        expect(checkBand).toHaveBeenCalledTimes(2);
        for (const [request] of checkBand.mock.calls) {
            expect(request.amount).toBe(
                reason === "amount_missing" ? undefined : 55_000_000,
            );
        }

        for (const output of [first, revised]) {
            expect(output.compensation).toEqual({ result: "unknown", reason });
            expect(
                output.resumeFacts.find(({ id }) => id === "f-band")?.sources[0]
                    ?.quote,
            ).toBe(reason);
        }
    },
);
