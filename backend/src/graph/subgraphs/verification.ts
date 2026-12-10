import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { Deps } from "../deps.js";
import type { BandResult, Fact } from "../types.js";
import type { S, U } from "../state.js";
import { withRetry } from "../retry.js";

const salaryLabel = String.raw`(?:(?:[0-9]{4}\s*년\s*)?(?:희망\s*)?연봉\s*[:：]?\s*)?`;
const integer = String.raw`(?:[0-9]{1,16}|[0-9]{1,3}(?:,[0-9]{3}){1,5})`;
const wonAmount = String.raw`(?<won>${integer})\s*(?:원|KRW)`;
const scaledAmount = String.raw`(?:(?<hundredMillions>${integer})\s*억\s*)?(?:(?<tenThousands>${integer})\s*만\s*)?원`;
const annualKrwQuote = new RegExp(`^${salaryLabel}(?:${wonAmount}|${scaledAmount})$`, "i");

function parseAnnualKrw(quote: string): number | undefined {
    const groups = annualKrwQuote.exec(quote.trim())?.groups;
    if (!groups) return undefined;

    const { won, hundredMillions, tenThousands } = groups;
    if (won === undefined && hundredMillions === undefined && tenThousands === undefined) {
        return undefined;
    }

    const amount =
        Number(won?.replaceAll(",", "") ?? 0) +
        Number(hundredMillions?.replaceAll(",", "") ?? 0) * 100_000_000 +
        Number(tenThousands?.replaceAll(",", "") ?? 0) * 10_000;
    return Number.isSafeInteger(amount) ? amount : undefined;
}

const VerifyState = Annotation.Root({
    fileId: Annotation<string>,
    role: Annotation<string>,
    policyVersion: Annotation<string>,
    // 첫 진입에서만 서류를 추출한다. 재심의 라운드는 부모의 최신 사실로 처우만 다시 조회한다.
    extract: Annotation<boolean>,
    facts: Annotation<Fact[]>({
        reducer: (a, b) => a.concat(b),
        default: () => [],
    }),
    band: Annotation<BandResult | null>({
        reducer: (_, b) => b,
        default: () => null,
    }),
});

export function buildVerification(deps: Deps) {
    const graph = new StateGraph(VerifyState)
        .addNode("fetch_and_extract", async (s) =>
            s.extract ? { facts: await deps.extractFacts(s.fileId) } : {},
        )
        .addNode("check_band", async (s) => {
            // 부모 reducer(upsertBy)는 같은 id면 나중 값이 이기므로 마지막 항목을 읽는다.
            const pay = s.facts.findLast((f) => f.id === "f-pay");
            // 원문은 보존하고, 여러 출처가 있으면 모두 같은 금액을 가리켜야 한다.
            const [firstAmount, ...otherAmounts] =
                pay?.sources.map(({ quote }) => parseAnnualKrw(quote)) ?? [];
            const amount = otherAmounts.every((value) => value === firstAmount)
                ? firstAmount
                : undefined;
            return {
                band: await withRetry(() =>
                    deps.checkBand({
                        role: s.role,
                        amount,
                        policyVersion: s.policyVersion,
                    }),
                ),
                // band: await deps.checkBand({
                //     role: s.role,
                //     amount,
                //     policyVersion: s.policyVersion,
                // }),
            };
        })
        .addEdge(START, "fetch_and_extract")
        .addEdge("fetch_and_extract", "check_band")
        .addEdge("check_band", END)
        .compile();

    // 부모 - 자식 키 이름이 다르므로 함수로 감싸 변환한다
    return async (s: S): Promise<U> => {
        // 재심의 라운드에서는 다시 추출하지 않는다. 다시 추출하면 recheck가 고친
        // 같은 id의 사실을 원문 값이 덮어써 되돌린다. 처우는 고친 사실로 다시 조회한다.
        // 첫 진입 판단은 mainSupervisor와 같은 신호(techReview === null)를 쓴다.
        const firstEntry = s.techReview === null;
        const out = await graph.invoke({
            fileId: s.driveFileId,
            role: s.role,
            policyVersion: s.policyVersion,
            extract: firstEntry,
            facts: firstEntry ? [] : s.resumeFacts,
        });

        const bandFact = out.band
            ? [
                  {
                      id: "f-band",
                      kind: "compensation" as const,
                      text: `처우 판정 ${out.band.result}`,
                      sources: [
                          {
                              docId: `policy-${out.band.policyVersion ?? "?"}`,
                              page: 0,
                              quote: out.band.ruleId ?? out.band.reason ?? "",
                          },
                      ],
                  },
              ]
            : [];
        return {
            // 재심의 라운드의 out.facts는 부모 값 그대로이므로 처우 사실만 올린다.
            resumeFacts: firstEntry ? [...out.facts, ...bandFact] : bandFact,
            compensation: out.band,
        };
    };
}
