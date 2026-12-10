import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";

type TraceRequest = { path?: string; headers: IncomingHttpHeaders; body: Buffer };
const requests: TraceRequest[] = [];
const collector = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
        requests.push({ path: request.url, headers: request.headers, body: Buffer.concat(chunks) });
        response.writeHead(200, { "content-type": "application/x-protobuf" }).end();
    });
});

let baseUrl: string;
beforeAll(async () => {
    collector.listen(0, "127.0.0.1");
    await once(collector, "listening");
    const address = collector.address();
    if (!address || typeof address === "string") throw new Error("missing loopback port");
    baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
        collector.close((error) => error ? reject(error) : resolve());
        collector.closeAllConnections();
    });
});

const backend = fileURLToPath(new URL("../../", import.meta.url));
const useSource = process.env.GRAPH_TRACE_TEST_BUILT === "0";
const tracingUrl = new URL(
    !useSource
        ? "../../dist/graph/tracing.js"
        : "../../src/graph/tracing.ts",
    import.meta.url,
);
const publicKey = "demo-public";
const secretKey = "demo-private";

async function runTracing(extraEnv: Record<string, string> = {}, argv0?: string) {
    requests.length = 0;
    const script = `
        import { getGlobalLogger } from "@langfuse/core";
        import { startTracing, finishTracing, recordStep } from ${JSON.stringify(tracingUrl.href)};

        const originalLogLevel = getGlobalLogger().getLevel();
        const tags = {
            runId: "trace-demo",
            mode: "peer",
            model: "fake",
            rubricVersion: "r1",
            pins: { tech: 1, hr: 3 },
        };
        const initialOtel = Object.entries(process.env).filter(([name]) => name.startsWith("OTEL_"));
        let error = null;
        try {
            startTracing();
            await recordStep(tags, "verification", async () => 42, () => ({ code: "complete" }));
        } catch (caught) {
            error = caught.message;
        } finally {
            await finishTracing();
        }
        const finalOtel = Object.entries(process.env).filter(([name]) => name.startsWith("OTEL_"));
        console.log(JSON.stringify({
            error,
            argv0: process.argv0,
            logLevelUnchanged: getGlobalLogger().getLevel() === originalLogLevel,
            environmentUnchanged: JSON.stringify(initialOtel) === JSON.stringify(finalOtel),
        }));
    `;
    const child = spawn(process.execPath, [
        ...(useSource ? ["--disable-warning=ExperimentalWarning", "--experimental-strip-types"] : []),
        "--input-type=module", "--eval", script,
    ], {
        argv0,
        cwd: backend,
        env: {
            LANGFUSE_BASE_URL: baseUrl,
            LANGFUSE_PUBLIC_KEY: publicKey,
            LANGFUSE_SECRET_KEY: secretKey,
            LANGFUSE_OTEL_COMPRESSION: "none",
            ...extraEnv,
        },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 5000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    const [code] = await once(child, "close");
    expect(code).toBe(0);
    const result: {
        error: string | null;
        argv0: string;
        logLevelUnchanged: boolean;
        environmentUnchanged: boolean;
    } = JSON.parse(stdout.trim().split("\n").at(-1) ?? "");
    return { ...result, logs: stdout + stderr };
}

const collectorSettings: Record<string, string>[] = [
    { OTEL_EXPORTER_OTLP_HEADERS: "x-demo-collector=synthetic-collector-value" },
    { OTEL_EXPORTER_OTLP_TRACES_HEADERS: "x-demo-traces=synthetic-traces-value" },
    {
        OTEL_EXPORTER_OTLP_HEADERS: "x-demo-collector=synthetic-collector-value",
        OTEL_EXPORTER_OTLP_TRACES_HEADERS: "x-demo-traces=synthetic-traces-value",
    },
    { OTEL_LOG_LEVEL: "DEBUG", OTEL_TRACES_SAMPLER: "synthetic-invalid-sampler" },
    {
        OTEL_EXPORTER_OTLP_TRACES_CLIENT_KEY: "/tmp/synthetic-collector-path",
        OTEL_EXPORTER_OTLP_ENDPOINT: "synthetic-invalid-endpoint",
    },
];

it.each(collectorSettings.map((settings) => [Object.keys(settings).join(", "), settings] as const))(
    "외부 수집기 설정 %s가 있으면 전송 전에 종료한다",
    async (_name, settings) => {
        const result = await runTracing(settings);
        expect.soft(requests).toHaveLength(0);
        expect(result.environmentUnchanged).toBe(true);
        expect.soft(result.logLevelUnchanged).toBe(true);
        for (const name of Object.keys(settings)) expect.soft(result.error ?? "").toContain(name);
        for (const value of Object.values(settings)) {
            if (value !== "DEBUG") expect.soft(result.logs.includes(value)).toBe(false);
        }
    },
    7000,
);

it.each([
    ["기본 실행 경로", undefined],
    ["별도 실행 이름", "/synthetic/argv0-trace-marker"],
] as const)("깨끗한 설정의 %s에서 고정 서비스 이름으로 전송한다", async (_label, argv0) => {
    const result = await runTracing({}, argv0);
    expect(result.error).toBeNull();
    expect(result.argv0).toBe(argv0 ?? process.execPath);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.path).toBe("/api/public/otel/v1/traces");
    expect(request?.headers.authorization).toBe(`Basic ${Buffer.from(`${publicKey}:${secretKey}`).toString("base64")}`);
    expect(request?.headers["x-langfuse-public-key"]).toBe(publicKey);
    expect(request?.body.includes("service.name")).toBe(true);
    expect.soft(request?.body.includes(result.argv0)).toBe(false);
    expect.soft(request?.body.includes("unknown_service")).toBe(false);
    expect(request?.body.includes("screening-graph-4a")).toBe(true);
}, 7000);
