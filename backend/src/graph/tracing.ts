import { getGlobalLogger, LogLevel } from "@langfuse/core";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { startObservation } from "@langfuse/tracing";
import { context, ROOT_CONTEXT } from "@opentelemetry/api";
import { NodeSDK } from "@opentelemetry/sdk-node";
import type { Pins } from "./types.js";

export type RunTags = {
    runId: string;
    mode: "independent" | "peer";
    model: string;
    rubricVersion: string;
    pins: Pins;
};

type TracedStep = "verification" | "peer_review";

let sdk: NodeSDK | undefined;

export function startTracing() {
    if (sdk) return;

    // The SDK can merge ambient collector config even with an explicit Langfuse destination.
    const ambientSettings = Object.keys(process.env)
        .filter((name) => name.toUpperCase().startsWith("OTEL_"))
        .sort();
    if (ambientSettings.length > 0) {
        throw new Error(`Langfuse tracing requires an environment without OpenTelemetry settings: ${ambientSettings.join(", ")}`);
    }

    // The exercise process shares this logger with the SDK's asynchronous exporter.
    getGlobalLogger().setLevel(LogLevel.NONE);
    const runtime = new NodeSDK({
        serviceName: "screening-graph-4a",
        autoDetectResources: false,
        logRecordProcessors: [],
        metricReaders: [],
        spanProcessors: [
            new LangfuseSpanProcessor({
                environment: "screening-graph",
                release: "",
                mediaUploadEnabled: false,
                shouldExportSpan: ({ otelSpan }) =>
                    otelSpan.instrumentationScope.name === "langfuse-sdk" &&
                    (otelSpan.name === "verification" || otelSpan.name === "peer_review"),
            }),
        ],
    });
    runtime.start();
    sdk = runtime;
}

export async function finishTracing() {
    try {
        await sdk?.shutdown();
    } finally {
        sdk = undefined;
    }
}

export async function recordStep<T>(
    tags: RunTags,
    step: TracedStep,
    work: () => Promise<T>,
    summary: (value: T) => { code: string; tokens?: number },
): Promise<T> {
    if (!sdk) return work();

    const span = context.with(ROOT_CONTEXT, () => startObservation(step, {
        metadata: {
            runId: tags.runId,
            mode: tags.mode,
            model: tags.model,
            rubricVersion: tags.rubricVersion,
            techVersion: tags.pins.tech,
            hrVersion: tags.pins.hr,
        },
    }));
    try {
        const result = await work();
        const { code, tokens } = summary(result);
        span.update({ output: { code, ...(tokens === undefined ? {} : { tokens }) } });
        return result;
    } catch (error) {
        span.update({ level: "ERROR", statusMessage: "step_failed" });
        throw error;
    } finally {
        span.end();
    }
}
