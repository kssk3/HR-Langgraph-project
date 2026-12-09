# Hands-on roadmap for the screening graph

kssk3 owns the TypeScript `Lang`Graph, role prompts and Langfuse integration code. Start by running one synthetic case with fixed tool and reviewer responses. The server team provides the runtime and integration adapters. This roadmap describes the exercises. Build and run commands will come with the runtime setup.

Read [the project plan](../docs/PLAN.md) for the screening and comparison requirements, [the handoff](../docs/handoff.md) for the workflow and reading list, and [the server plan](SERVER_PLAN.md) for the execution boundary. All cases below are synthetic.

## Work on your branch

Once the common documents are committed on `main`, use the implementation branch named for the graph in [the integration plan](../docs/INTEGRATION_PLAN.md). If server and graph development overlap, use separate worktrees and coordinate edits to shared backend package and lock files before changing them.

| Owner | Files |
| --- | --- |
| kssk3 | `backend/src/graph/` for state, nodes, routing, reducers and subgraphs. `backend/src/prompts/` for role prompts. kssk3 also implements prompt-version lookup and execution tracing at the graph runner boundary. Proposed location for learning checks: `backend/test/graph/`. |
| Server owner | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/` and `backend/test/server/` for HTTP, storage, integration adapters and a fake graph runner. |

## Start with one complete run

Use a synthetic backend-developer candidate, `candidate-01`. The test résumé on page 1 says the candidate implemented API pagination. Give the candidate an annual KRW pay request within the synthetic band. Feed both reviewers the same source note and give them fixed agreeing assessments. Use a fake publisher that records the requested payload. Keep the network, database and real model out of this first run.

Before running, write down one prediction for the current exercise. After running, capture the case ID, observed node sequence, changed state keys and the reason for any difference from your prediction. Keep the fixed input and the expectations in your graph checks so you can run them again after the next change.

| Step | Read and build | Predict before running | Stop when you observe this |
| --- | --- | --- | --- |
| 1. State and success path | Use the Graph API entry in the handoff reading list. Define parent state and the smallest set of nodes and edges for `candidate-01`. | Which state keys should the agreement node be able to read? | The trace reaches agreement with `reconciliationAttempts = 0`, one decision is recorded, and the fake publisher receives exactly three interview questions linked to the résumé or a recorded item to verify. |
| 2. Subgraphs and state updates | Use the subgraphs and parallel state entries in the handoff reading list. Put document verification and reviewer collaboration in their own subgraphs. | What will the reviewers see if a compensation result is still only in the child state? | The parent carries source-backed findings with document and page references and the versioned compensation result. If sources disagree, both claims and their references remain visible. `techReview` and `hrReview` both survive and read the same evidence before seeing each other's drafts. |
| 3. Disagreement and reconciliation | Use the routing material in the Graph API entry and the handoff's recirculation example. Set the annual request to KRW 65 million and the synthetic upper bound to KRW 60 million. In one variant, make a verified exception rule available on the first recheck. Leave it unresolved in a second variant. | Which node should run next when the reviewers agree on skill evidence but disagree on the compensation outcome? | The temporary disagreement and its sources appear in the record. The first variant agrees after one recheck, with the changed opinion tied to the rule. The second reaches `needs_review` after two, records the unresolved issue once and creates zero final cards under the current provisional rule. Retrying a failed tool call does not advance the round counter. |
| 4. Prompts and output shape | Use the handoff entries on prompts and versioning. Write one role prompt at a time and start with the same expected output shape used by the fixed reviewer. Try a case with missing evidence. | Where should the reviewer record uncertainty when the source needed for a claim is missing? 그 내용을 열린 항목(`openIssues`)에 적으면, 두 검토의 판정이 같을 때 합의 노드는 다음에 어느 노드를 실행할까? | The response passes the agreed shape check, carries uncertainty or an open issue, and cites evidence for the claims it does make. Record the prompt version when using a real model. 열린 항목은 발행을 막는 신호다. 두 검토가 같은 판정을 내도 열린 항목이 남아 있으면 합의로 보지 않고 재확인으로 보내며, 재확인 2회 후에도 남으면 `needs_review`로 끝난다. `Review`에는 불확실성만 담는 별도 필드가 없으므로 `openIssues`에는 발행 전에 확인해야 할 미해결 항목만 적고, 이미 근거로 뒷받침한 주장은 적지 않는다. 근거가 빠진 사례에서 응답이 이 규칙대로 나뉘는지 확인한다. |
| 4A. Langfuse 직접 연결 | 4단계의 두 역할 프롬프트를 대상으로, 심사 시작 시 각 버전을 한 번 조회해 실행 상태에 저장한다. 재심의 노드는 저장된 버전을 읽게 하고, 그래프 실행기에 추적 기록 전송을 연결한다. 먼저 고정 응답과 로컬 기록기로 시험한다. | 첫 심사 뒤 프롬프트 레이블을 새 버전으로 옮기면, 같은 실행의 재심의와 다음 신규 실행은 각각 어느 버전을 읽을까? | 합성 사례에서 재심의는 최초 버전, 신규 실행은 변경된 버전을 사용한다. 6단계의 테스트 서비스 연결 때 가명 실행 ID로 실제 Langfuse 기록을 찾아 실행 방식, 모델, 평가 기준·프롬프트 버전, 도구 결과 코드, 단계별 시간과 수집 가능한 토큰 수를 대조한다. 이력서 원문과 연락처가 전송 내용에서 제외됐는지도 확인한다. |
| 5. Compare the two modes | Use the experiment section of the project plan. Begin both modes from the same case, source facts, initial reviewer drafts and model/settings/prompt versions. Keep the publisher fake. | Which input or state change would prevent you from attributing the result to peer review and reconciliation together? | Keep the independent synthesis and the peer-review run records. Compare supported decisions, unresolved or missed conflicts, and correct recheck/hold behavior. Run a fresh-evidence scenario separately and mark the point when evidence changed. |
| 6. Connect the server and check replay | Use the handoff's persistence entry and the server plan. Supply the real graph runner and use the server-provided test storage and adapters. | Which saved `thread_id` and checkpoint should the runner use after the test process restarts? | One POST returns a `thread_id` the GET can read. The same thread resumes at the recorded point after a test restart, with one entry for the affected round. Record live test evidence separately from the fixed-response checks. |

## Hand off the runner

Give the server owner the graph entry point, an example input and resulting state from a test run, and instructions to obtain progress for a supplied `thread_id`. Include the graph's meaning of active, agreed, held and failed outcomes and its distinction between a saved decision and a confirmed publication. Align exact HTTP names and error responses with [the shared contract draft](../docs/scope-hr-langgraph.md).

If you get stuck, identify the last node whose output matches your prediction, then inspect the next node's input. Start with the handoff reading entry for that boundary. An example run and one unmatched state key are enough to review a learning check together.
