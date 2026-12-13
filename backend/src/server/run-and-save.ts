import type { FastifyBaseLogger } from "fastify";

type LogContext = { requestId: string; traceId?: string };

export async function runAndSave<T>(
    log: FastifyBaseLogger,
    context: LogContext,
    run: () => Promise<T>,
    save: (result: T) => Promise<unknown>,
): Promise<void> {
    const fields = {
        requestId: context.requestId,
        traceId: context.traceId,
    };
    const started = Date.now();
    const result = await run().catch((error: unknown) => {
        log.error({ ...fields, event: "screening.runner_failed" });
        throw error;
    });
    await save(result).catch((error: unknown) => {
        log.error({ ...fields, event: "screening.result_write_failed" });
        throw error;
    });

    log.info({
        ...fields,
        event: "screening.result_saved",
        durationMs: Date.now() - started,
    });
}
