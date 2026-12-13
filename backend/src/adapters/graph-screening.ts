import type { S } from "../graph/state.js";
import type { SyntheticJob } from "./fake-screening.js";

type Runner = {
    run(
        threadId: string,
        input: Pick<S, "caseId" | "driveFileId" | "role" | "policyVersion">,
        claimSignal?: AbortSignal,
    ): Promise<S>;
};

export function makeGraphScreening<T>(
    runner: Runner,
    policyVersion: string,
    mapResult: (result: S) => T,
): (job: SyntheticJob, claimSignal?: AbortSignal) => Promise<T> {
    return async ({ threadId, driveFileId, role }, claimSignal) => {
        const result = await runner.run(threadId, {
            caseId: threadId,
            driveFileId,
            role,
            policyVersion,
        }, claimSignal);
        return mapResult(result);
    };
}
