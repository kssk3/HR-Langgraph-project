import { format } from "node:util";
import { context, createContextKey } from "@opentelemetry/api";
import { expect, it, vi } from "vitest";

const exported = vi.hoisted(() => ({
    spans: [] as { name: string; attributes: Record<string, unknown> }[],
    publicKey: "synthetic-public-canary",
    secretKey: "synthetic-secret-canary",
    baseUrl: "https://synthetic-sdk-canary.invalid",
}));

vi.mock("@langfuse/otel", async (importOriginal) => {
    const { LangfuseSpanProcessor } = await importOriginal<typeof import("@langfuse/otel")>();

    return {
        LangfuseSpanProcessor: class extends LangfuseSpanProcessor {
            constructor(options: ConstructorParameters<typeof LangfuseSpanProcessor>[0]) {
                super({
                    ...options,
                    exportMode: "immediate",
                    exporter: {
                        export(spans, complete) {
                            exported.spans.push(...spans);
                            complete({ code: 0 });
                        },
                        async shutdown() {},
                    },
                });
            }
        },
    };
});

it("실제 SDK는 호출자 문맥과 설정값을 단계 추적이나 로그에 노출하지 않는다", async () => {
    vi.stubEnv("LANGFUSE_DEBUG", "true");
    vi.stubEnv("LANGFUSE_LOG_LEVEL", "DEBUG");
    vi.stubEnv("LANGFUSE_PUBLIC_KEY", exported.publicKey);
    vi.stubEnv("LANGFUSE_SECRET_KEY", exported.secretKey);
    vi.stubEnv("LANGFUSE_BASE_URL", exported.baseUrl);
    vi.stubEnv("LANGFUSE_TRACING_ENVIRONMENT", "synthetic-env-canary");
    vi.stubEnv("LANGFUSE_RELEASE", "synthetic-release-canary");
    const output: string[] = [];
    const errorText = "synthetic-lookup-error-canary";
    const debug = vi.spyOn(console, "debug").mockImplementation((...args) => {
        output.push(format(...args));
    });
    const errorLog = vi.spyOn(console, "error").mockImplementation((...args) => {
        output.push(format(...args));
    });

    // A real SDK request is resolved here. The test never opens a network connection.
    const lookup = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({
            name: "screen-tech",
            type: "text",
            version: 1,
            prompt: "v1 {{facts}}",
            labels: [],
            config: {},
            tags: [],
        }))
        .mockResolvedValueOnce(Response.json({ message: errorText }, { status: 400 }));
    vi.stubGlobal("fetch", lookup);

    const { getGlobalLogger, LogLevel, propagateAttributes } = await import("@langfuse/core");
    const { finishTracing, recordStep, startTracing } = await import("../../src/graph/tracing.js");
    const { langfusePromptSource } = await import("../../src/prompts/langfuse.js");
    const callerKey = createContextKey("caller");
    const result = { text: "synthetic-work-canary" };
    const failure = new Error("synthetic-step-error-canary");
    const tags = {
        runId: "graph-demo",
        mode: "peer",
        model: "fake",
        rubricVersion: "r1",
        pins: { tech: 1, hr: 3 },
    } satisfies Parameters<typeof recordStep>[0];

    try {
        expect(getGlobalLogger().getLevel()).toBe(LogLevel.DEBUG);
        startTracing();
        try {
            await context.with(context.active().setValue(callerKey, "caller-value"), () =>
                propagateAttributes({
                    userId: "synthetic-user-canary",
                    sessionId: "synthetic-session-canary",
                    metadata: { note: "synthetic-context-canary" },
                    asBaggage: true,
                }, async () => {
                    await expect(recordStep(tags, "verification", async () => {
                        expect(context.active().getValue(callerKey)).toBe("caller-value");
                        return result;
                    }, () => ({ code: "completed", tokens: 0 }))).resolves.toBe(result);
                    await expect(recordStep(tags, "peer_review", async () => {
                        expect(context.active().getValue(callerKey)).toBe("caller-value");
                        throw failure;
                    }, () => ({ code: "unreachable" }))).rejects.toBe(failure);
                }),
            );
        } finally {
            await finishTracing();
        }

        expect(exported.spans.map(({ name }) => name)).toEqual(["verification", "peer_review"]);
        expect(exported.spans[0]?.attributes).toMatchObject({
            "langfuse.observation.metadata.runId": '"graph-demo"',
            "langfuse.observation.metadata.techVersion": "1",
            "langfuse.observation.output": '{"code":"completed","tokens":0}',
        });
        expect(exported.spans[1]?.attributes).toMatchObject({
            "langfuse.observation.level": "ERROR",
            "langfuse.observation.status_message": "step_failed",
        });
        const attributes = JSON.stringify(exported.spans.map(({ attributes }) => attributes));
        for (const value of [
            "synthetic-user-canary", "synthetic-session-canary", "synthetic-context-canary",
            "synthetic-env-canary", "synthetic-release-canary", result.text, failure.message,
        ]) {
            expect.soft(attributes.includes(value), `exported ${value}`).toBe(false);
        }
        expect.soft(output.join("\n").includes(exported.publicKey), "trace constructor logging").toBe(false);

        // Give the prompt boundary an independently debug-enabled logger.
        getGlobalLogger().setLevel(LogLevel.DEBUG);
        output.length = 0;
        const source = langfusePromptSource();
        const vars = { facts: "synthetic facts", band: "null" };
        await expect(source.render("tech", tags.pins, vars)).resolves.toBe("v1 synthetic facts");
        await expect(source.render("tech", tags.pins, vars)).rejects.toThrow(errorText);
        expect(lookup).toHaveBeenCalledTimes(2);
        for (const value of [exported.publicKey, exported.secretKey, exported.baseUrl, errorText]) {
            expect.soft(output.join("\n").includes(value), `logged ${value}`).toBe(false);
        }
        expect(process.env.LANGFUSE_DEBUG).toBe("true");
        expect(process.env.LANGFUSE_LOG_LEVEL).toBe("DEBUG");
    } finally {
        debug.mockRestore();
        errorLog.mockRestore();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    }
});
