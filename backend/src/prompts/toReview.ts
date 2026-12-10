import { GROUNDLESS_VERDICT_TOPIC, type Fact, type Review } from "../graph/types.js";
import { ReviewSchema } from "./reviewSchema.js";

// 모델 응답을 형식 검사(zod)하고 Review로 바꾼다.
// facts에 없는 근거 id를 단 이유는 근거로 인정하지 않고 openIssues로 옮긴다.

export function toReview(
    raw: unknown,
    who: Review["reviewer"],
    round: number,
    facts: Fact[],
): Review {
    const parsed = ReviewSchema.parse(raw);
    const known = new Set(facts.map((f) => f.id));
    const openIssues = [...parsed.openIssues];
    const reasons = parsed.reasons.filter((r) => {
        const grounded = r.factIds.every((id) => known.has(id));
        if (!grounded) openIssues.push(`확인 필요: 근거 없는 판단 - ${r.text}`);
        return grounded;
    });
    // pass/fail은 근거가 하나 이상 남아야 한다. 없으면 열린 항목으로 남겨 합의를 막는다.
    if (parsed.verdict !== "hold" && reasons.length === 0)
        openIssues.push(GROUNDLESS_VERDICT_TOPIC);
    return {
        reviewer: who,
        round,
        verdict: parsed.verdict,
        reasons,
        openIssues,
    };
}
