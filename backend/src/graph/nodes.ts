import type { Deps } from "./deps.js";
import type { S, U } from "./state.js";
import type { Conflict } from "./types.js";

export const MAX_RECHECKS = 2;

export const mainSupervisor =
    (deps: Deps) =>
    async (s: S): Promise<U> => {
        // 첫 진입: 기준 버전만 정하고 지나간다.
        if (s.techReview === null)
            return { policyVersion: s.policyVersion || "v1" };
        // 재심의 진입: 미해결 이견을 다시 확인하라 자료를 가져온다. 여기서만 횟수를 올린다ㅏ.
        const open = s.conflictReasons
            .filter((c) => !c.resolved)
            .map((c) => c.topic);
        const newFacts = await deps.recheck(open, s.policyVersion);
        return {
            resumeFacts: newFacts,
            reconciliationAttempts: s.reconciliationAttempts + 1,
        };
    };

export const consensus = async (s: S): Promise<U> => {
    const t = s.techReview!;
    const h = s.hrReview!;
    const agree = t.verdict === h.verdict && t.verdict !== "hold";

    const conflicts: Conflict[] = agree
        ? s.conflictReasons.map((c) => ({ ...c, resolved: true }))
        : [
              {
                  id: `verdict-${t.verdict}-vs-${h.verdict}`,
                  topic: [...t.openIssues, ...h.openIssues][0] ?? "verdict",
                  resolved: false,
                  factIds: [...t.reasons, ...h.reasons].flatMap(
                      (r) => r.factIds,
                  ),
              },
          ];
    if (!agree) return { isConsensus: false, conflictReasons: conflicts };

    return {
        isConsensus: true,
        conflictReasons: conflicts,
        finalDecision: {
            verdict: t.verdict as "pass" | "fail",
            reasons: [...t.reasons, ...h.reasons],
        },

        // 질문 3개: 근거 팩트 또는 아직 확인할 항목에 연결
        interviewQuestions: s.resumeFacts
            .slice(0, 3)
            .map((f) => `[${f.id}] ${f.text} - 구체적으로 설명해 주세요.`),
    };
};

export const routeAfterConsensus = (
    s: S,
): "publish" | "main_supervisor" | "hold" => {
    if (s.isConsensus) return "publish";
    if (s.reconciliationAttempts >= MAX_RECHECKS) return "hold";
    return "main_supervisor";
};

export const hold = async (_s: S): Promise<U> => ({
    status: "needs_review",
});

export const publish =
    (deps: Deps) =>
    async (s: S): Promise<U> => {
        const key = `${s.caseId}:${s.reconciliationAttempts}`; // thread 판정 버전 기반 발행 키
        const { url } = await deps.publish({
            caseId: s.caseId,
            decision: s.finalDecision,
            questions: s.interviewQuestions,
            key,
        });
        return { notionUrl: url, status: "published" };
    };
