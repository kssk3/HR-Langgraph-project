import { describe, expect, it, vi } from "vitest";
import { buildGraph, type NodeObserver } from "../../src/graph/build.js";
import type { Pins, Role } from "../../src/graph/types.js";
import { pinPrompts } from "../../src/prompts/pins.js";
import { makeFakeDeps } from "./fixtures.js";

const providers = vi.hoisted(() => ({
    getPrompt: vi.fn(),
    createModel: vi.fn(),
    invokeModel: vi.fn(),
    observation: vi.fn(),
}));

vi.mock("@langfuse/client", () => ({
    LangfuseClient: class {
        prompt = { get: providers.getPrompt };
    },
}));

vi.mock("@langchain/openai", () => ({
    ChatOpenAI: class {
        constructor(options: unknown) {
            providers.createModel(options);
        }

        withStructuredOutput() {
            return { invoke: providers.invokeModel };
        }
    },
}));

vi.mock("@langfuse/otel", () => ({ LangfuseSpanProcessor: class {} }));
vi.mock("@langfuse/tracing", () => ({ startObservation: providers.observation }));
vi.mock("@opentelemetry/sdk-node", () => ({
    NodeSDK: class {
        start() {}
        async shutdown() {}
    },
}));

const input = {
    caseId: "c4a",
    driveFileId: "d",
    role: "backend",
    policyVersion: "v1",
};

describe("4A · 프롬프트 버전 고정", () => {
    it("저장한 버전은 유지되고 새 고정은 이동한 레이블을 따른다", async () => {
        const labels = { tech: 1, hr: 3 };
        const lookup = async (role: Role) => labels[role];
        const saved = await pinPrompts(lookup);
        const checkpoint = JSON.stringify(saved);
        labels.tech = 2;

        expect(JSON.parse(checkpoint)).toEqual({ tech: 1, hr: 3 });
        expect(await pinPrompts(lookup)).toEqual({ tech: 2, hr: 3 });
    });

    it("재심의는 처음 고정한 버전을 쓰고 다음 실행은 새 버전을 쓴다", async () => {
        const labels = { tech: 1, hr: 3 };
        const seen: { who: Role; round: number; pins: Pins | null }[] = [];
        const { deps } = makeFakeDeps({
            pinPrompts: () => pinPrompts(async (role) => labels[role]),
            draftReview: async (who, _facts, _band, round, pins) => {
                seen.push({ who, round, pins });
                const needsRecheck = who === "hr" && round === 0;
                return {
                    reviewer: who,
                    round,
                    verdict: needsRecheck ? "hold" : "pass",
                    reasons: [{ text: "근거", factIds: ["f-pagination"] }],
                    openIssues: needsRecheck ? ["compensation_exception"] : [],
                };
            },
            recheck: async () => {
                labels.tech = 2;
                return [];
            },
        });
        const graph = buildGraph(deps).compile();

        const first = await graph.invoke(input);
        const originalPins = { tech: 1, hr: 3 };
        expect(first.reconciliationAttempts).toBe(1);
        expect(first.promptVersions).toEqual(originalPins);
        expect(seen).toHaveLength(4);
        expect(seen).toEqual(expect.arrayContaining([
            { who: "tech", round: 0, pins: originalPins },
            { who: "hr", round: 0, pins: originalPins },
            { who: "tech", round: 1, pins: originalPins },
            { who: "hr", round: 1, pins: originalPins },
        ]));

        seen.length = 0;
        const next = await graph.invoke({ ...input, caseId: "c4a-2" });
        const newPins = { tech: 2, hr: 3 };
        expect(next.promptVersions).toEqual(newPins);
        expect(seen).toHaveLength(4);
        expect(seen.map(({ pins }) => pins)).toEqual(Array(4).fill(newPins));
    });
});

describe("4A · 실행 추적", () => {
    it("추적 시작 전에도 작업 결과와 원래 오류를 그대로 돌려준다", async () => {
        const { recordStep } = await import("../../src/graph/tracing.js");
        providers.observation.mockClear();
        const tags = {
            runId: "run-001",
            mode: "peer",
            model: "fake",
            rubricVersion: "r1",
            pins: { tech: 1, hr: 1 },
        } satisfies Parameters<typeof recordStep>[0];
        const error = new Error("boom");

        await expect(recordStep(tags, "verification", async () => 42, (value) => ({
            code: String(value),
        }))).resolves.toBe(42);
        await expect(recordStep(tags, "peer_review", async () => {
            throw error;
        }, () => ({ code: "unreachable" }))).rejects.toBe(error);
        expect(providers.observation).not.toHaveBeenCalled();
    });

    it("재심의가 없는 실행은 근거 확인과 동료 심사를 한 번씩 관찰한다", async () => {
        const steps: Parameters<NodeObserver>[0][] = [];
        const observe: NodeObserver = (step, run) => {
            steps.push(step);
            return run();
        };
        const { deps } = makeFakeDeps();

        await buildGraph(deps, { crossReview: true }, observe).compile().invoke(input);

        expect(steps).toEqual(["verification", "peer_review"]);
    });

    it("추적에는 정해진 결과 코드와 오류 표시만 기록한다", async () => {
        const { finishTracing, recordStep, startTracing } = await import("../../src/graph/tracing.js");
        const tags = {
            runId: "case-a",
            mode: "peer",
            model: "fake",
            rubricVersion: "r1",
            pins: { tech: 1, hr: 3 },
        } satisfies Parameters<typeof recordStep>[0];
        const result = { facts: ["synthetic fact"] };
        const error = new Error("synthetic failure details");
        const span = { update: vi.fn(), end: vi.fn() };
        providers.observation.mockReturnValue(span);
        startTracing();
        try {
            await expect(recordStep(tags, "verification", async () => result, () => ({
                code: "completed",
                tokens: 0,
            }))).resolves.toBe(result);
            await expect(recordStep(tags, "peer_review", async () => {
                throw error;
            }, () => ({ code: "unreachable" }))).rejects.toBe(error);
            expect(providers.observation).toHaveBeenCalledWith("verification", {
                metadata: {
                    runId: "case-a",
                    mode: "peer",
                    model: "fake",
                    rubricVersion: "r1",
                    techVersion: 1,
                    hrVersion: 3,
                },
            });
            expect(span.update.mock.calls).toEqual([
                [{ output: { code: "completed", tokens: 0 } }],
                [{ level: "ERROR", statusMessage: "step_failed" }],
            ]);
            expect(span.end).toHaveBeenCalledTimes(2);
        } finally {
            await finishTracing();
        }
    });
});

describe("4A · 외부 서비스 경계", () => {
    it("레이블은 새로 조회하고 저장된 버전으로만 렌더링한다", async () => {
        const { langfusePromptSource } = await import("../../src/prompts/langfuse.js");
        let currentTech = 1;
        const failure = new Error("prompt unavailable");
        providers.getPrompt.mockImplementation(async (
            name: string,
            options: { label?: string; cacheTtlSeconds?: number; version?: number },
        ) => {
            if (options.label === "candidate" && options.cacheTtlSeconds === 0) {
                return { type: "text", version: name === "screen-tech" ? currentTech : 3 };
            }
            if (name === "screen-tech" && options.version === 1 && options.label === undefined) {
                return { type: "text", version: 1, compile: ({ facts }: { facts: string }) => `v1 ${facts}` };
            }
            if (options.version === 2) return { type: "text", version: 1 };
            if (options.version === 3) return { type: "chat", version: 3 };
            throw failure;
        });
        const source = langfusePromptSource("candidate");
        const pins = await source.pin();
        currentTech = 2;
        expect(await source.pin()).toEqual({ tech: 2, hr: 3 });
        const vars = { facts: "합성 근거", band: "null" };
        await expect(source.render("tech", pins, vars)).resolves.toBe("v1 합성 근거");
        await expect(source.render("tech", { ...pins, tech: 2 }, vars)).rejects.toThrow("different prompt version");
        await expect(source.render("tech", { ...pins, tech: 3 }, vars)).rejects.toThrow("invalid text prompt");
        await expect(source.render("tech", { ...pins, tech: 9 }, vars)).rejects.toBe(failure);
    });

    it("고정 버전 없이 심사를 시작하지 않고 모의 모델의 근거를 검증한다", async () => {
        const { makeLiveDraftReview } = await import("../../src/prompts/reviewers.live.js");
        const render = vi.fn().mockResolvedValue("synthetic prompt");
        const pins = { tech: 1, hr: 3 };
        const draft = makeLiveDraftReview({ pin: async () => pins, render }, "fake-model");

        await expect(draft("tech", [], null, 0, null)).rejects.toThrow("prompt versions are not pinned");
        expect(render).not.toHaveBeenCalled();
        expect(providers.createModel).not.toHaveBeenCalled();
        expect(providers.invokeModel).not.toHaveBeenCalled();

        providers.invokeModel.mockResolvedValue({
            verdict: "pass",
            reasons: [{ text: "unknown claim", factIds: ["unknown"] }],
            openIssues: [],
        });
        const review = await draft("tech", [], null, 1, pins);
        expect(providers.createModel).toHaveBeenCalledWith({ model: "fake-model", temperature: 0 });
        expect(render).toHaveBeenCalledWith("tech", pins, { facts: "[]", band: "null" });
        expect(providers.invokeModel).toHaveBeenCalledWith("synthetic prompt");
        expect(review.reasons).toEqual([]);
        expect(review.openIssues).toContain("확인 필요: 근거 없는 판단 - unknown claim");
    });
});
