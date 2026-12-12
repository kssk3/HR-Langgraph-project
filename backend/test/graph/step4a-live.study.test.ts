import { randomUUID } from "node:crypto";
import { MemorySaver } from "@langchain/langgraph";
import { expect, it } from "vitest";
import type { NodeObserver } from "../../src/graph/build.js";
import { createScreeningRunner } from "../../src/graph/runner.js";
import {
    finishTracing,
    recordStep,
    startTracing,
} from "../../src/graph/tracing.js";
import { langfusePromptSource } from "../../src/prompts/langfuse.js";
import { makeLiveDraftReview } from "../../src/prompts/reviewers.live.js";
import { makeFakeDeps } from "./fixtures.js";

it.skipIf(process.env.RUN_LANGFUSE_STUDY !== "1")(
    "합성 사례로 고정 프롬프트와 단계 추적을 확인한다.",
    async () => {
        const model = process.env.STUDY_OPENAI_MODEL;
        if (!model) throw new Error("STUDY_OPENAI_MODEL을 지정하세요.");

        const source = langfusePromptSource();
        const pins = await source.pin();
        const runId = randomUUID();
        const tags = {
            runId,
            mode: "peer" as const,
            model,
            rubricVersion: "v1",
            pins,
        };
        const observe: NodeObserver = (step, work) =>
            recordStep(tags, step, work, () => ({ code: "complete" }));
        const { deps } = makeFakeDeps({
            pinPrompts: async () => pins,
            draftReview: makeLiveDraftReview(source, model),
        });

        startTracing();
        try {
            const runner = createScreeningRunner(
                deps,
                new MemorySaver(),
                observe,
            );
            const result = await runner.start(runId, {
                caseId: "synthetic-4a",
                driveFileId: "synthetic-doc",
                role: "backend",
                policyVersion: "v1",
            });
            expect(result.promptVersions).toEqual(pins);
            console.info({ runId, pins });
        } finally {
            await finishTracing();
        }
    },
    60_000,
);
