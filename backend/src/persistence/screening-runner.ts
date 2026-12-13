import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Deps } from "../graph/deps.js";
import { createScreeningRunner } from "../graph/runner.js";

/** The checkpoint store could not be reached. The same job can be retried later. */
export class CheckpointUnavailableError extends Error {
    constructor(cause: unknown) {
        super("Checkpoint storage is unavailable", { cause });
        this.name = "CheckpointUnavailableError";
    }
}

/** The worker lost its job claim, so this run must stop touching the thread. */
export class ClaimLostError extends Error {
    constructor(cause?: unknown) {
        super("The screening job claim was lost", { cause });
        this.name = "ClaimLostError";
    }
}

function hasError(error: unknown, name: string) {
    let current = error;
    for (let depth = 0; current instanceof Error && depth < 8; depth++) {
        if (current.name === name) return true;
        current = current.cause;
    }
    return false;
}

export const isCheckpointUnavailable = (error: unknown) =>
    hasError(error, "CheckpointUnavailableError");
export const isClaimLost = (error: unknown) => hasError(error, "ClaimLostError");

// The claim signal of the run that is calling the saver. Graph calls inherit it.
const claim = new AsyncLocalStorage<AbortSignal | undefined>();

async function fenced<T>(operation: () => Promise<T>): Promise<T> {
    const signal = claim.getStore();
    if (signal?.aborted) throw new ClaimLostError(signal.reason);
    try {
        return await operation();
    } catch (error) {
        if (signal?.aborted) throw new ClaimLostError(signal.reason);
        throw new CheckpointUnavailableError(error);
    }
}

type SaverArgs<K extends "getTuple" | "list" | "put" | "putWrites"> = Parameters<
    PostgresSaver[K]
>;

/**
 * Tags storage errors so the worker can retry them, and refuses checkpoint access
 * after the job claim is lost.
 */
class FencedSaver extends PostgresSaver {
    override getTuple(...args: SaverArgs<"getTuple">) {
        return fenced(() => super.getTuple(...args));
    }

    override async *list(...args: SaverArgs<"list">) {
        const tuples = await fenced(async () => {
            const found = [];
            for await (const tuple of super.list(...args)) found.push(tuple);
            return found;
        });
        yield* tuples;
    }

    override put(...args: SaverArgs<"put">) {
        return fenced(() => super.put(...args));
    }

    override putWrites(...args: SaverArgs<"putWrites">) {
        return fenced(() => super.putWrites(...args));
    }
}

export async function openScreeningRunner(
    dbUrl: string,
    deps: Deps,
    onIdleError: () => void = () => {},
) {
    const pool = new pg.Pool({
        connectionString: dbUrl,
        connectionTimeoutMillis: 2000,
        statement_timeout: 5000,
    });
    pool.on("error", onIdleError);
    const saver = new FencedSaver(pool);
    try {
        // Two new servers can otherwise both try to install the same saver migration.
        const migration = await pool.connect();
        try {
            await migration.query("BEGIN");
            await migration.query("SELECT pg_advisory_xact_lock(40931, 2)");
            await saver.setup();
            await migration.query("COMMIT");
        } catch (error) {
            await migration.query("ROLLBACK").catch(() => undefined);
            throw error;
        } finally {
            migration.release();
        }
        const runner = createScreeningRunner(deps, saver);
        return {
            close: () => saver.end(),
            // `claimSignal` aborts when the worker loses its job lock. The next checkpoint
            // read or write then stops this run, so a recovering worker is the only writer.
            run(
                threadId: string,
                input: Parameters<typeof runner.start>[1],
                claimSignal?: AbortSignal,
            ) {
                return claim.run(claimSignal, async () => {
                    const snapshot = await runner.read(threadId);
                    if (!snapshot.values.caseId)
                        return runner.start(threadId, input);
                    if (snapshot.next.length > 0) return runner.resume(threadId);
                    return snapshot.values;
                });
            },
        };
    } catch (error) {
        await saver.end().catch(() => undefined);
        throw error;
    }
}
