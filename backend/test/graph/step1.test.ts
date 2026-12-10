import { describe, expect, it } from "vitest";
import { buildGraphStep1 } from "../../src/graph/build.js";
import { makeFakeDeps } from "./fixtures.js";

describe("1단계 · 정상 경로", () => {
    it("candidate-01은 재심의 0회로 합의하고 질문 3개를 발행한다", async () => {
        const { deps, published } = makeFakeDeps();
        const graph = buildGraphStep1(deps);

        const out = await graph.invoke({
            caseId: "candidate-01",
            driveFileId: "drive-01",
            role: "backend",
            policyVersion: "v1",
        });

        expect(out.reconciliationAttempts).toBe(0);
        expect(out.isConsensus).toBe(true);
        expect(out.status).toBe("published");
        expect(published).toHaveLength(1);
        expect(
            (published[0] as { questions: string[] }).questions,
        ).toHaveLength(3);
    });
});
