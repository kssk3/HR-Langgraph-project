import { expect, it } from "vitest";
import { buildGraph } from "../../src/graph/build.js";
import type { Fact } from "../../src/graph/types.js";
import { makeFakeDeps } from "./fixtures.js";

const input = {
    caseId: "interview-question-wording",
    driveFileId: "synthetic-resume",
    role: "backend",
    policyVersion: "v1",
};

function fact(id: string, text: string): Fact {
    return {
        id,
        text,
        kind: "verified",
        sources: [{ docId: input.driveFileId, page: 1, quote: text }],
    };
}

function graphWithFacts(facts: Fact[], crossReview: boolean) {
    const { deps, published } = makeFakeDeps({
        extractFacts: async () => facts,
        draftReview: async (reviewer, _facts, _band, round) => ({
            reviewer,
            round,
            verdict: "pass",
            reasons: [{ text: "요건 충족", factIds: facts.map(({ id }) => id) }],
            openIssues: [],
        }),
    });
    return { graph: buildGraph(deps, { crossReview }).compile(), published };
}

const trialCases = [
    {
        id: "pdf-1-1",
        text: "Fixture-only message queue",
        question: "이 방식의 장점과 제약은 무엇인가요? 선택에 참여했다면 어떤 기준을 고려했나요?",
    },
    {
        id: "pdf-1-2",
        text: "Implemented retries and backoff",
        question: "이 사례에서 재시도 여부를 어떤 기준으로 판단했나요? 간격을 두었다면 어떻게 정했나요?",
    },
    {
        id: "pdf-1-3",
        text: "Tested interruption recovery",
        question: "정상 동작을 확인하려면 어떤 상황을 재현하고, 어떤 결과를 성공 기준으로 삼겠나요?",
    },
];

it.each([true, false])(
    "시험 PDF의 근거에 따라 질문을 만들고 같은 문구를 발행한다 (교차 검토 %s)",
    async (crossReview) => {
        const ordered = crossReview ? trialCases : [...trialCases].reverse();
        const { graph, published } = graphWithFacts(
            ordered.map(({ id, text }) => fact(id, text)),
            crossReview,
        );

        const result = await graph.invoke(input);

        expect(result.status).toBe("published");
        expect(result.interviewQuestionsWithEvidence).toEqual(
            ordered.map(({ id, text, question }) => ({
                text: `[${id}] ${text} - ${question}`,
                evidenceIds: [id],
            })),
        );
        expect(published).toMatchObject([
            { questions: result.interviewQuestionsWithEvidence.map(({ text }) => text) },
        ]);
    },
);

it("한국어 근거에서도 재시도와 복구 검증을 구분하고 미분류 근거는 맡은 부분을 묻는다", async () => {
    const { graph } = graphWithFacts([
        fact("f-audit", "서비스 변경 기록 정리"),
        fact("f-recovery", "장애 상황에서 복구 테스트 수행"),
        fact("f-retry", "API 요청 재시도 정책 구현"),
    ], true);
    const result = await graph.invoke(input);

    expect(result.interviewQuestions).toEqual([
        "[f-audit] 서비스 변경 기록 정리 - 이 항목에서 직접 맡은 부분이 있다면 무엇인가요?",
        "[f-recovery] 장애 상황에서 복구 테스트 수행 - 정상 동작을 확인하려면 어떤 상황을 재현하고, 어떤 결과를 성공 기준으로 삼겠나요?",
        "[f-retry] API 요청 재시도 정책 구현 - 이 사례에서 재시도 여부를 어떤 기준으로 판단했나요? 간격을 두었다면 어떻게 정했나요?",
    ]);
});

it("재시도하지 않았다는 근거에는 재시도 여부를 정한 기준을 묻는다", async () => {
    const text = "중복 처리를 막기 위해 재시도 없이 실패로 반환";
    const { graph } = graphWithFacts([
        fact("f-no-retry", text),
        fact("f-changes", "서비스 변경 기록 정리"),
        fact("f-resume", "업무 처리 내역 작성"),
    ], false);
    const result = await graph.invoke(input);

    expect(result.interviewQuestionsWithEvidence[0]).toEqual({
        text: `[f-no-retry] ${text} - 이 사례에서 재시도 여부를 어떤 기준으로 판단했나요? 간격을 두었다면 어떻게 정했나요?`,
        evidenceIds: ["f-no-retry"],
    });
});

it("근거가 부족하면 이전 이견에서 확인할 자료를 묻고 기존 근거 ID만 연결한다", async () => {
    const { graph } = graphWithFacts([fact("f-duration", "프로젝트에서 API 구현")], true);
    const result = await graph.invoke({
        ...input,
        conflictReasons: [{
            id: "topic-duration",
            topic: "프로젝트 참여 기간",
            resolved: false,
            factIds: ["f-duration", "missing-fact"],
        }],
    });

    expect(result.status).toBe("published");
    expect(result.interviewQuestionsWithEvidence).toHaveLength(3);
    expect(result.interviewQuestionsWithEvidence.at(-1)).toEqual({
        text: "[확인 필요] 프로젝트 참여 기간 - 이 내용을 확인할 수 있는 자료나 기록은 무엇인가요?",
        evidenceIds: ["f-duration"],
    });
});
