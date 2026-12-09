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
    const verify = async (s: S): Promise<U> => {
        // 재심의 라운드에서는 다시 추출하지 않는다.
        // recheck가 고친 사실과 id가 같으면 원문 추출값이 덮어써서 되돌려지기 때문이다.
        // 첫 진입 판단은 mainSupervisor와 같은 신호(techReview === null)를 쓴다.
        if (s.techReview !== null) return {};
        return { resumeFacts: await deps.extractFacts(s.driveFileId) };
    };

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
