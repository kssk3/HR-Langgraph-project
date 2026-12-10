import { expect, it } from "vitest";
import { buildGraph } from "../../src/graph/build.js";
import { makeFakeDeps } from "./fixtures.js";

it("처우 결과가 부모 상태로 올라오고, 두 심사위원이 같은 팩트를 읽는다", async () => {
    const seen: Record<string, string[]> = {};
    const { deps } = makeFakeDeps({
        draftReview: async (who, facts, _b, round) => {
            seen[who] = facts.map((f) => f.id);
            return {
                reviewer: who,
                round,
                verdict: "pass",
                reasons: [{ text: "ok", factIds: ["f-pagination"] }],
                openIssues: [],
            };
        },
    });
    const out = await buildGraph(deps).compile().invoke({
        caseId: "c1",
        driveFileId: "d1",
        role: "backend",
        policyVersion: "v1",
    });

    expect(out.compensation?.result).toBe("within_band");
    expect(out.resumeFacts.some((f) => f.id === "f-band")).toBe(true);
    expect(seen.tech).toEqual(seen.hr);
    expect(out.techReview).not.toBeNull();
    expect(out.hrReview).not.toBeNull();
});

it("출처가 다른 두 주장은 서로 다른 id로 기록되어 출처와 함께 모두 남는다", async () => {
    const { deps } = makeFakeDeps({
        extractFacts: async () => [
            {
                id: "f-pay-resume",
                kind: "claim",
                text: "희망 연봉 5,500만 원",
                sources: [{ docId: "resume-01", page: 2, quote: "55,000,000 KRW" }],
            },
            {
                id: "f-pay-cover",
                kind: "claim",
                text: "희망 연봉 6,500만 원",
                sources: [{ docId: "cover-01", page: 1, quote: "65,000,000 KRW" }],
            },
        ],
    });
    const out = await buildGraph(deps).compile().invoke({
        caseId: "c2b",
        driveFileId: "d1",
        role: "backend",
        policyVersion: "v1",
    });

    const pay = out.resumeFacts.filter((f) => f.id.startsWith("f-pay-"));
    expect(pay.map((f) => f.sources[0]?.docId).sort()).toEqual(["cover-01", "resume-01"]);
    expect(pay.every((f) => (f.sources[0]?.page ?? 0) > 0)).toBe(true);
});
