import type { Deps } from "../deps.js";
import type { S, U } from "../state.js";

export function buildPeerReview(
    deps: Deps,
    opts: { crossReview: boolean } = { crossReview: true },
) {
    return async (s: S): Promise<U> => {
        const r = s.reconciliationAttempts;

        // 1) 서로 보지 않고 같은 자료로 초안 (병렬)
        const [tech, hr] = await Promise.all([
            deps.draftReview(
                "tech",
                s.resumeFacts,
                s.compensation,
                r,
                s.promptVersions,
            ),
            deps.draftReview(
                "hr",
                s.resumeFacts,
                s.compensation,
                r,
                s.promptVersions,
            ),
        ]);

        if (!opts.crossReview) return { techReview: tech, hrReview: hr };

        // 2) 상대 초안을 읽고 유지 / 변경 기록
        const [t2, h2] = await Promise.all([
            deps.crossReview("tech", tech, hr, s.resumeFacts, s.compensation, s.promptVersions),
            deps.crossReview("hr", hr, tech, s.resumeFacts, s.compensation, s.promptVersions),
        ]);

        const conflictId = s.conflictReasons.find((conflict) => !conflict.resolved)?.id ?? null;
        return {
            techReview: t2.updated,
            hrReview: h2.updated,
            peerRounds: [
                {
                    roundId: `r${r}-tech`,
                    reviewer: "tech",
                    keptOrChanged: t2.keptOrChanged,
                    becauseFactIds: t2.becauseFactIds,
                    note: t2.note,
                    review: t2.updated,
                    conflictId,
                },
                {
                    roundId: `r${r}-hr`,
                    reviewer: "hr",
                    keptOrChanged: h2.keptOrChanged,
                    becauseFactIds: h2.becauseFactIds,
                    note: h2.note,
                    review: h2.updated,
                    conflictId,
                },
            ],
        };
    };
}
