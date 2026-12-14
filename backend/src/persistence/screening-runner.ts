import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Deps } from "../graph/deps.js";
import { runWithExecutionSignal } from "../graph/execution.js";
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
type ClaimScope = { signal: AbortSignal; operations: Set<Promise<unknown>> };
const claim = new AsyncLocalStorage<ClaimScope>();

async function runWithinClaim<T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> {
    if (!signal) return operation();
    if (signal.aborted) throw new ClaimLostError(signal.reason);
    const scope: ClaimScope = { signal, operations: new Set() };
    let onAbort: () => void = () => {};
    const stopped = new Promise<never>((_, reject) => {
        onAbort = () => reject(new ClaimLostError(signal.reason));
        signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
        return await Promise.race([claim.run(scope, () => runWithExecutionSignal(signal, operation)), stopped]);
    } finally {
        signal.removeEventListener("abort", onAbort);
        // Do not release the job lock while a dispatched checkpoint write can still finish.
        await Promise.allSettled(scope.operations);
    }
}

async function fenced<T>(operation: () => Promise<T>): Promise<T> {
    const scope = claim.getStore();
    const signal = scope?.signal;
    if (signal?.aborted) throw new ClaimLostError(signal.reason);
    const pending = operation();
    scope?.operations.add(pending);
    try {
        return await pending;
    } catch (error) {
        if (signal?.aborted) throw new ClaimLostError(signal.reason);
        throw new CheckpointUnavailableError(error);
    } finally {
        scope?.operations.delete(pending);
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
            // After `claimSignal` aborts, this run starts no new checkpoint calls.
            // A timeout can drain dispatched calls before releasing a healthy job lock.
            // If the connection drops, PostgreSQL can release the lock while calls are still draining.
            // A write already sent on a separate connection can still finish.
            run(
                threadId: string,
                input: Parameters<typeof runner.start>[1],
                claimSignal?: AbortSignal,
            ) {
                return runWithinClaim(claimSignal, async () => {
                    const snapshot = await runner.read(threadId);
                    if (!snapshot.values.caseId)
                        return runner.start(threadId, input);
                    // Pending writes can empty "next" before the graph reaches a terminal state.
                    if (snapshot.next.length > 0 || snapshot.values.status === "running")
                        return runner.resume(threadId);
                    return snapshot.values;
                });
            },
        };
    } catch (error) {
        await saver.end().catch(() => undefined);
        throw error;
    }
}
