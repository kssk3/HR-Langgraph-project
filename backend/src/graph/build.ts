import { END, START, StateGraph } from "@langchain/langgraph";
import type { Deps } from "./deps.js";
import {
    consensus,
    hold,
    mainSupervisor,
    publish,
    routeAfterConsensus,
} from "./nodes.js";
import { ScreeningState, type S, type U } from "./state.js";

export function buildGraphStep1(deps: Deps) {
    const verify = async (s: S): Promise<U> => ({
        resumeFacts: await deps.extractFacts(s.driveFileId),
    });

    const review = async (s: S): Promise<U> => ({
        techReview: await deps.draftReview(
            "tech",
            s.resumeFacts,
            s.compensation,
            s.reconciliationAttempts,
        ),
        hrReview: await deps.draftReview(
            "hr",
            s.resumeFacts,
            s.compensation,
            s.reconciliationAttempts,
        ),
    });

    return new StateGraph(ScreeningState)
        .addNode("main_supervisor", mainSupervisor(deps))
        .addNode("verify", verify)
        .addNode("review", review)
        .addNode("consensus", consensus)
        .addNode("publish", publish(deps))
        .addNode("hold", hold)
        .addEdge(START, "main_supervisor")
        .addEdge("main_supervisor", "verify")
        .addEdge("verify", "review")
        .addEdge("review", "consensus")
        .addConditionalEdges("consensus", routeAfterConsensus, [
            "publish",
            "main_supervisor",
            "hold",
        ])
        .addEdge("publish", END)
        .addEdge("hold", END)
        .compile();
}
