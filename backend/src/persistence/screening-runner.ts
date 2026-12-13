import pg from "pg";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Deps } from "../graph/deps.js";
import { createScreeningRunner } from "../graph/runner.js";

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
    const saver = new PostgresSaver(pool);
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
            async run(
                threadId: string,
                input: Parameters<typeof runner.start>[1],
            ) {
                const snapshot = await runner.read(threadId);
                if (!snapshot.values.caseId)
                    return runner.start(threadId, input);
                if (snapshot.next.length > 0) return runner.resume(threadId);
                return snapshot.values;
            },
        };
    } catch (error) {
        await saver.end().catch(() => undefined);
        throw error;
    }
}
