import { z } from "zod";

export const ReviewSchema = z.object({
    verdict: z.enum(["pass", "fail", "hold"]),
    reasons: z.array(
        z.object({
            text: z.string(),
            factIds: z.array(z.string()).min(1),
        }),
    ),
    openIssues: z.array(z.string()), // 근거가 없으면 여기에 적는다
});
