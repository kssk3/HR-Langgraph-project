import { getGlobalLogger, LogLevel } from "@langfuse/core";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { startObservation } from "@langfuse/tracing";
import { context, ROOT_CONTEXT } from "@opentelemetry/api";
import { NodeSDK } from "@opentelemetry/sdk-node";
import type { Pins } from "./types.js";

// 실습 프로세스 시작 시 한 번 호출한다. 호출하지 않으면 기록은 아무 데도 전송되지 않는다(no-op).
let sdk: NodeSDK | undefined;

// 추적에 보내는 값은 이것뿐이다.
// 그래프 상태(이력서 원문 연락처)는 넘기지 않는다.
export type RunTags = {
    runId: string; // 합성 사례에 발급한 가명 ID
    mode: "independent" | "peer";
    model: string;
    rubricVersion: string;
    pins: Pins;
};

type TracedStep = "verification" | "peer_review";
type TracingDestination = { publicKey: string; secretKey: string; baseUrl: string };
const SYNTHETIC_SPAN = "run-synthetic-screening";
const TRIAL_SPAN = "run-external-trial";
type ServerMode = "synthetic" | "external-trial";

export function startTracing(syntheticDestination?: TracingDestination, serverMode: ServerMode = "synthetic") {
    if (sdk) return;

    // The SDK can merge ambient collector config even with an explicit Langfuse destination.
    const ambientSettings = Object.keys(process.env)
        .filter((name) => name.toUpperCase().startsWith("OTEL_"))
        .sort();
    if (ambientSettings.length > 0) {
        throw new Error(
            `Langfuse tracing requires an environment without OpenTelemetry settings: ${ambientSettings.join(", ")}`,
        );
    }

    // The exercise process shares this logger with the SDK's asynchronous exporter.
    getGlobalLogger().setLevel(LogLevel.NONE);
    const allowedNames = syntheticDestination
        ? [serverMode === "synthetic" ? SYNTHETIC_SPAN : TRIAL_SPAN]
        : ["verification", "peer_review"];
    const runtime = new NodeSDK({
        serviceName: syntheticDestination ? "hr-screening-api" : "screening-graph-4a",
        autoDetectResources: false,
        logRecordProcessors: [],
        metricReaders: [],
        spanProcessors: [
            new LangfuseSpanProcessor({
                ...syntheticDestination,
                environment: syntheticDestination ? `hr-${serverMode}` : "screening-graph",
                release: "",
                mediaUploadEnabled: false,
                shouldExportSpan: ({ otelSpan }) =>
                    otelSpan.instrumentationScope.name === "langfuse-sdk" &&
                    allowedNames.includes(otelSpan.name),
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

export function recordSyntheticScreening<T>(work: (traceId?: string) => Promise<T>): Promise<T> {
    return recordServerScreening(work, "synthetic");
}

export async function recordServerScreening<T>(
    work: (traceId?: string) => Promise<T>, mode: ServerMode,
): Promise<T> {
    if (!sdk) return work();

    let span;
    try {
        span = context.with(ROOT_CONTEXT, () =>
            startObservation(mode === "synthetic" ? SYNTHETIC_SPAN : TRIAL_SPAN, { metadata: { mode } }),
        );
    } catch {
        return work();
    }

    let completed = false;
    try {
        const result = await work(span.traceId);
        completed = true;
        return result;
    } finally {
        try {
            try {
                span.update(completed
                    ? { output: { code: "complete" } }
                    : { level: "ERROR", statusMessage: "screening_failed", output: { code: "failed" } });
            } finally {
                span.end();
            }
        } catch {
            // The optional observer must not change the runner's outcome.
        }
    }
}

export async function recordStep<T>(
    tags: RunTags,
    step: TracedStep,
    work: () => Promise<T>,
    summary: (value: T) => { code: string; tokens?: number },
): Promise<T> {
    if (!sdk) return work();

    const span = context.with(ROOT_CONTEXT, () =>
        startObservation(step, {
            metadata: {
                runId: tags.runId,
                mode: tags.mode,
                model: tags.model,
                rubricVersion: tags.rubricVersion,
                techVersion: tags.pins.tech,
                hrVersion: tags.pins.hr,
            },
        }),
    );
    try {
        const result = await work();
        const { code, tokens } = summary(result);
        span.update({
            output: { code, ...(tokens === undefined ? {} : { tokens }) },
        });
        return result;
    } catch (error) {
        span.update({ level: "ERROR", statusMessage: "step_failed" });
        throw error;
    } finally {
        span.end();
    }
}
