import { END, START, StateGraph } from "@langchain/langgraph";
import { beforeEach, expect, it, vi } from "vitest";
import { runWithExecutionSignal } from "../../src/graph/execution.js";
import { ScreeningState } from "../../src/graph/state.js";
import { buildPeerReview } from "../../src/graph/subgraphs/peer.js";
import type { BandResult, Pins, Review } from "../../src/graph/types.js";
import { makeLiveReviews } from "../../src/prompts/reviewers.live.js";
import type { PromptSource } from "../../src/prompts/source.js";
import { candidate01Facts, makeFakeDeps } from "./fixtures.js";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@langchain/openai", () => ({
    ChatOpenAI: class {
        withStructuredOutput() { return { invoke }; }
    },
}));

const pins = { tech: 3, hr: 5 };
const band: BandResult = { result: "above_band", ruleId: "be-l2", policyVersion: "v2" };

function promptSource() {
    return {
        pin: vi.fn<PromptSource["pin"]>(async () => ({ tech: 99, hr: 99 })),
        render: vi.fn<PromptSource["render"]>(async (role, versions, vars) =>
            `Rubric ${role}@${versions[role]}\nFacts: ${vars.facts}\nBand: ${vars.band}`),
    };
}

beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue({
        verdict: "pass", reasons: [{ text: "Known evidence", factIds: ["f-pagination"] }], openIssues: [],
    });
});

it("applies each pinned role rubric and compensation result to drafts and revised outcomes", async () => {
    const source = promptSource();
    const { deps } = makeFakeDeps({ ...makeLiveReviews(source, "fixture"), pinPrompts: source.pin });
    const graph = new StateGraph(ScreeningState)
        .addNode("peer", buildPeerReview(deps))
        .addEdge(START, "peer")
        .addEdge("peer", END)
        .compile();
    const modelInputs: { content: string; signal?: AbortSignal }[] = [];
    invoke.mockImplementation(async (messages: [string, string][], options: { signal?: AbortSignal }) => {
        const content = messages.at(-1)![1];
        const isRevision = messages[0]![1].includes("Reassess your draft");
        const isHr = content.includes("Rubric hr@5");
        modelInputs.push({ content, signal: options.signal });
        return {
            verdict: isRevision && isHr ? "hold" : "pass",
            reasons: [
                { text: "Known evidence", factIds: ["f-pagination"] },
                ...(isRevision ? [{ text: "Unsupported claim", factIds: ["unknown"] }] : []),
            ],
            openIssues: isRevision && isHr ? ["compensation_exception"] : [],
        };
    });
    const controller = new AbortController();
    const state = await runWithExecutionSignal(controller.signal, () => graph.invoke({
        caseId: "cross-review-fixture", driveFileId: "resume-01", role: "backend", policyVersion: "v2",
        promptVersions: pins, compensation: band, resumeFacts: candidate01Facts, reconciliationAttempts: 2,
    }));

    expect(source.pin).not.toHaveBeenCalled();
    expect(modelInputs).toHaveLength(4);
    for (const role of ["tech", "hr"] as const) {
        const inputs = modelInputs.filter(input => input.content.includes(`Rubric ${role}@${pins[role]}`));
        expect(inputs).toHaveLength(2);
        for (const { content, signal } of inputs) {
            expect(content).toContain(`Band: ${JSON.stringify(band)}`);
            expect(signal).toBe(controller.signal);
        }
    }
    expect(state.techReview).toMatchObject({ reviewer: "tech", verdict: "pass", round: 2 });
    expect(state.hrReview).toMatchObject({ reviewer: "hr", verdict: "hold", round: 2 });
    expect(state.hrReview?.openIssues).toContain("compensation_exception");
    expect(state.hrReview?.openIssues).toContain("확인 필요: 근거 없는 판단 - Unsupported claim");
    expect(state.peerRounds).toEqual(expect.arrayContaining([
        expect.objectContaining({
            roundId: "r2-tech", keptOrChanged: "kept", becauseFactIds: ["f-pagination"], review: state.techReview,
        }),
        expect.objectContaining({
            roundId: "r2-hr", keptOrChanged: "changed", becauseFactIds: ["f-pagination"], review: state.hrReview,
        }),
    ]));
});

it.each([null, { tech: 3 } as Pins])("rejects missing role pins (%j) before rendering or invocation", async versions => {
    const source = promptSource();
    const { crossReview } = makeLiveReviews(source, "fixture");
    const mine: Review = { reviewer: "tech", round: 1, verdict: "pass", reasons: [], openIssues: [] };
    const other: Review = { ...mine, reviewer: "hr" };
    await expect(crossReview("tech", mine, other, candidate01Facts, band, versions))
        .rejects.toThrow("prompt versions are not pinned");
    expect(source.render).not.toHaveBeenCalled();
    expect(source.pin).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
});
