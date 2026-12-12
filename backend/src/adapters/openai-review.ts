import { ChatOpenAI } from "@langchain/openai";
import type { Deps } from "../graph/deps.js";
import { hrPrompt } from "../prompts/hr.js";
import { ReviewSchema } from "../prompts/reviewSchema.js";
import { techPrompt } from "../prompts/tech.js";
import { toReview } from "../prompts/toReview.js";

const model = new ChatOpenAI({
    model: "gpt-6-luna",
    temperature: 0,
}).withStructuredOutput(ReviewSchema);

const prompts = { tech: techPrompt, hr: hrPrompt };

export const dreftReviewLive: Deps["draftReview"] = async (
    who,
    facts,
    band,
    round,
) => {
    const raw = await model.invoke(
        prompts[who](JSON.stringify(facts), JSON.stringify(band)),
    );
    return toReview(raw, who, round, facts); // 근거 없는 id는 openIssues로
};
