import { z } from "zod";
import type { Deps } from "../graph/deps.js";

const bandOutput = z.discriminatedUnion("result", [
    z.object({
        result: z.enum(["within_band", "above_band", "below_band"]),
        ruleId: z.string().min(1),
        policyVersion: z.string().min(1),
    }),
    z.object({
        result: z.literal("unknown"),
        reason: z.enum([
            "amount_missing",
            "policy_unavailable",
            "level_unresolved",
        ]),
        ruleId: z.string().optional(),
        policyVersion: z.string().optional(),
    }),
]);

export function makeScreeningTools(
    readFacts: Deps["extractFacts"],
    callBandTool: (arguments_: Record<string, unknown>) => Promise<unknown>,
    levelFor: (role: string) => string | undefined,
): Pick<Deps, "extractFacts" | "checkBand"> {
    return {
        extractFacts: readFacts,
        async checkBand({ role, amount, policyVersion }) {
            const level = levelFor(role);
            if (level === undefined)
                return { result: "unknown", reason: "level_unresolved" };

            const response = bandOutput.parse(
                await callBandTool({
                    role,
                    level,
                    currency: "KRW",
                    period: "annual",
                    policyVersion,
                    ...(amount === undefined ? {} : { amount }),
                }),
            );

            if (
                response.policyVersion !== undefined &&
                response.policyVersion !== policyVersion
            ) {
                throw new Error("Compensation policy version mismatch");
            }

            return response;
        },
    };
}
