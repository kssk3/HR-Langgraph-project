import { ChatOpenAI } from "@langchain/openai";
import type { Deps } from "../graph/deps.js";
import { ReviewSchema } from "./reviewSchema.js";
import type { PromptSource } from "./source.js";
import { toReview } from "./toReview.js";

function createReviewModel(model: string) {
    return new ChatOpenAI({ model, temperature: 0 }).withStructuredOutput(
        ReviewSchema,
    );
}

export function makeLiveDraftReview(
    source: PromptSource,
    model: string,
): Deps["draftReview"] {
    let reviewer: ReturnType<typeof createReviewModel> | undefined;

    return async (who, facts, band, round, pins) => {
        if (pins === null) throw new Error("prompt versions are not pinned");

        const prompt = await source.render(who, pins, {
            facts: JSON.stringify(facts),
            band: JSON.stringify(band),
        });
        reviewer ??= createReviewModel(model);
        return toReview(await reviewer.invoke(prompt), who, round, facts);
    };
}
