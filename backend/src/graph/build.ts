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
import { buildPeerReview } from "./subgraphs/peer.js";
import { buildVerification } from "./subgraphs/verification.js";

export type NodeObserver = (
    step: "verification" | "peer_review",
    run: () => Promise<U>,
) => Promise<U>;

const passThrough: NodeObserver = (_step, run) => run();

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
            s.promptVersions,
        ),
        hrReview: await deps.draftReview(
            "hr",
            s.resumeFacts,
            s.compensation,
            s.reconciliationAttempts,
            s.promptVersions,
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

export function buildGraph(
    deps: Deps,
    opts = { crossReview: true },
    observe: NodeObserver = passThrough,
) {
    const verification = buildVerification(deps);
    const peerReview = buildPeerReview(deps, opts);

    return new StateGraph(ScreeningState)
        .addNode("main_supervisor", mainSupervisor(deps))
        .addNode("verification", (s: S) =>
            observe("verification", () => verification(s)),
        )
        .addNode("peer_review", (s: S) =>
            observe("peer_review", () => peerReview(s)),
        )
        .addNode("consensus", consensus)
        .addNode("publish", publish(deps))
        .addNode("hold", hold)
        .addEdge(START, "main_supervisor")
        .addEdge("main_supervisor", "verification")
        .addEdge("verification", "peer_review")
        .addEdge("peer_review", "consensus")
        .addConditionalEdges("consensus", routeAfterConsensus, [
            "publish",
            "main_supervisor",
            "hold",
        ])
        .addEdge("publish", END)
        .addEdge("hold", END);
    // compile은 호출하는 쪽에서: buildGraph(deps).compile({ checkpointer })
}
