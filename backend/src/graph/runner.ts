import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { buildGraph, type NodeObserver } from "./build.js";
import type { Deps } from "./deps.js";
import type { S } from "./state.js";

type ScreeningInput = Pick<
    S,
    "caseId" | "driveFileId" | "role" | "policyVersion"
>;

function threadConfig(threadId: string) {
    return { configurable: { thread_id: threadId } };
}

export function createScreeningRunner(
    deps: Deps,
    checkpointer: BaseCheckpointSaver,
    observe?: NodeObserver,
) {
    const graph = buildGraph(deps, { crossReview: true }, observe).compile({
        checkpointer,
    });

    return {
        start: (threadId: string, input: ScreeningInput) =>
            graph.invoke(input, threadConfig(threadId)),
        read: (threadId: string) => graph.getState(threadConfig(threadId)),
        resume: (threadId: string) =>
            graph.invoke(null, threadConfig(threadId)),
    };
}
