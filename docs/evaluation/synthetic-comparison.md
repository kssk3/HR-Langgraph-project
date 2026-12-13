# Synthetic screening comparison

Source: [step5.compare.test.ts](../../backend/test/graph/step5.compare.test.ts), executed in the local `main` working copy at base `644871e`. The 8 tests passed. For the table, a second run used an isolated copy of the same tests and added output for terminal state, disagreement, recheck count, and mock cards. The table counts six case groups. Case 5-3 has two variants, and an additional test exercises the collaborative half of `c3b` on its own.

| Case | Independent review | Collaborative review | Evidence and remaining issue |
| --- | --- | --- | --- |
| Initial agreement | Both pass. Published, 0 rechecks, 1 mock card. | Both pass. Published, 0 rechecks, 1 mock card. | Both reach agreement and record three interview questions. Each question cites a fact in the run. |
| 5-1 · Technical pass and above the band | Tech passes, HR holds. Needs review, 0 rechecks, 0 cards. | Tech passes, HR holds. Needs review, 2 rechecks, 0 cards. | Both read the same file ID once and start with the same evidence. `f-band` remains above band and `compensation_exception` stays open. |
| `c3a` · Agreement after recheck | Tech passes, HR holds. Needs review, 0 rechecks, 0 cards. | Both pass. Published, 1 recheck, 1 mock card. | The collaborative recheck obtains `f-exception` and closes `compensation_exception`. Both runs start from the same evidence. This case measures the end-to-end effect of retrieving new evidence. |
| 5-2 · Conflicting document claims | Both hold. Needs review, 0 rechecks, 0 cards. | Both hold. Needs review, 2 rechecks, 0 cards. | `f-project-period` carries the résumé’s 3 months and portfolio’s 9 months. The conflict `project_period_mismatch` stays open in both runs. |
| 5-3 · Expected pay missing | Both pass. Published, 0 rechecks, 1 mock card. | Both pass. Published, 0 rechecks, 1 mock card. | `f-band` records `unknown / amount_missing`. The fixed reviewers choose to advance in this fixture. |
| 5-3 · Policy lookup unavailable | Both pass. Published, 0 rechecks, 1 mock card. | Both pass. Published, 0 rechecks, 1 mock card. | The supplied amount is 55,000,000 KRW annually. `f-band` records `unknown / policy_unavailable`. The fixed reviewers choose to advance in this fixture. |
| `c3b` · Unresolved after two rechecks | Tech passes, HR holds. Needs review, 0 rechecks, 0 cards. | Tech passes, HR holds. Needs review, 2 rechecks, 0 cards. | No exception clause becomes available. Both preserve the open `compensation_exception` and withhold a final card. |

The comparison uses fixture responses and an in-memory card list. The two above-band hold groups exercise overlapping behavior. A mock card does not establish Notion publication. Cost, model latency, live decisions, and live-tool outcomes were outside this run. See the [evidence plan](../EVIDENCE_PLAN.md) for the criteria for a matched live comparison.
