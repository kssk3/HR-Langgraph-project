import { MemorySaver } from "@langchain/langgraph";
import { expect, it, vi } from "vitest";
import type { Deps } from "../../src/graph/deps.js";
import { createScreeningRunner } from "../../src/graph/runner.js";
import { candidate01Facts, makeFakeDeps } from "./fixtures.js";

it("발행 실패 후 같은 스레드에서 발행부터 재개한다", async () => {
    const extractFacts = vi.fn<Deps["extractFacts"]>(
        async () => candidate01Facts,
    );
    const { deps, published } = makeFakeDeps({ extractFacts });
    const publish = vi
        .fn(deps.publish)
        .mockRejectedValueOnce(new Error("카드 생성 전 실패"));
    const depsWithFailure = { ...deps, publish };
    const saver = new MemorySaver();
    const first = createScreeningRunner(depsWithFailure, saver);
    const threadId = "study-step6-thread";
    const input = {
        caseId: "c6",
        driveFileId: "d",
        role: "backend",
        policyVersion: "v1",
    };

    await expect(first.start(threadId, input)).rejects.toThrow(
        "카드 생성 전 실패",
    );
    const saved = await first.read(threadId);
    expect(saved.next).toEqual(["publish"]);
    expect(saved.values).toMatchObject({
        status: "running",
        finalDecision: { verdict: "pass" },
        notionUrl: null,
    });
    expect(published).toHaveLength(0);

    const fresh = createScreeningRunner(depsWithFailure, new MemorySaver());
    expect((await fresh.read(threadId)).values).toEqual({});

    const reopened = createScreeningRunner(depsWithFailure, saver);
    const result = await reopened.resume(threadId);
    expect(result).toMatchObject({
        status: "published",
        finalDecision: saved.values.finalDecision,
        notionUrl: "https://notion.test/fake-page",
    });
    expect(extractFacts).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls.map(([request]) => request.key)).toEqual([
        "c6:0",
        "c6:0",
    ]);
    expect(published).toHaveLength(1);
    expect((await reopened.read(threadId)).next).toEqual([]);
    expect((await reopened.read("study-step6-other-thread")).values).toEqual(
        {},
    );
});
