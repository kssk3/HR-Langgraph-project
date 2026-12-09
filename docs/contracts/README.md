# HR screening contract fixtures

Fixture format `1.0.0` · 2026-12-09 · User decision 195 applied to the HTTP, graph runner and first-case examples

These files provide exact sample values and expected observations. JSON keys, status labels and error bodies are proposed where the project plans specify behavior but leave the wire format open. Fixture metadata belongs to the files. API and tool payloads are the nested objects identified below.

| File | How to use it |
| --- | --- |
| [HTTP examples](http.v1.json) | `post.examples` holds request bodies and expected responses. `get.examples` holds responses for authorized lookups and lookup errors. Use the accepted `thread_id` in the GET path, a missing synthetic ID for the not-found case, and an unauthorized caller for the forbidden case. `requesterId` is fixture test context outside the request body. Test `negativeClientExample` separately. |
| [Graph runner examples](graph-runner.v1.json) | `input` is the proposed server handoff. `snapshots` illustrate progress, hold, completion and failure. The `held` snapshot includes the reason, checks and evidence in `adminReviewRequest`. These are boundary examples for a fake runner. kssk3 decides the authored graph's state schema and runner interface. |
| [Compensation tool examples](compensation.v1.json) | Send `examples.*.input` to `check_compensation_band` and compare its decoded business value to `output`. The MCP transport envelope is outside these fixtures. |
| [First synthetic case](above-band.v1.json) | Compare both methods from one fixed evidence set and one pair of initial reviews. A supplemental run adds a synthetic policy clause. A separate manual approval scenario tests the held case. Keep both outside the paired comparison. |

## Behavior confirmed in decision 195

- **POST duplicate intake.** A successful POST returns `202` and a `thread_id` after durable intake. If the same requester reuses a key already used for intake, return `409` for both the same and a different payload, with no `thread_id` in the rejection. A new key with the same file and role may be accepted. A different requester can use the same key. An unconfirmed write does not return `202`.
- **GET without permission.** An existing dossier the requester may not read returns `403` and the message “이 심사 결과를 조회할 권한이 없습니다.” The body contains the error only. A missing dossier still returns `404`.
- **Notion approval after two rounds.** Under `needs_review`, send one approval-request card with the unresolved reason, what the administrator should check and the supporting evidence. The held example exposes it as `adminReview.status: pending_approval` with a separate card URL. `publication.status: not_requested` and no final URL or decision show that the final card has yet to be issued. Keep waiting if the administrator's identity or permission cannot be verified. Only a verified, authorized administrator's explicit approval permits final publication. The approved example preserves the unresolved peer conflict and records who approved. Use stable keys so duplicate intake, repeated hold delivery and approval retries cannot create a second approval card or final card. Card creation and final publication use separate keys. An unconfirmed final publication retains its decision and key without a page URL. Check by key before another create attempt.

## F7 — Screening complete without a publication request

The `get.examples.completed-not-requested` example uses the F7 synthetic response and the stable fixture thread ID. When `status` is `completed`, `isConsensus` is `true` and `publication.status` is `not_requested`, the screening has ended by agreement and no Notion publication was requested. The saved conclusion and interview questions remain available. The publication key, page ID, URL and error are null.

- **Completed without a request.** Display the conclusion and “Notion 발행 요청 없음”. Stop automatic dossier requests as soon as this response arrives. There is no Notion result link or polling-limit warning for this completed run.
- **Waiting for administrator approval.** `get.examples.held` is `needs_review` with `adminReview.status: pending_approval`. Its final `publication.status` is also `not_requested`, so check the dossier and approval status before deciding to stop. Keep the administrator approval card and the existing approval tracking behavior.
- **Waiting for Notion confirmation.** In `get.examples.publication-pending`, a publication request has already been made and its status is `pending_confirmation`. Keep the existing behavior for checking that request.

## Other behavior specified in the project plans
- The compensation upper bound is inclusive. Missing pay and policy lookup failure produce `unknown` with a reason. The pinned v1 result stays `above_band` even though the default v2 rule returns `within_band` for the same amount. Each successful lookup reports the applied rule and version.
- The above-band case keeps technical evidence and compensation evidence separate and asks the chair to recheck exception eligibility. Count a reconciliation round when the chair starts one. A retry of a tool call keeps the counter. The frozen comparison keeps evidence, reviews and settings identical and uses a mock publisher. Log the new policy clause only in the supplemental run.

## Decisions before implementation can rely on the proposed shape

| Topic | Proposed fixture choice | Decision owner |
| --- | --- | --- |
| Intake JSON and key scope | `drive_file_id`, `role`, `idempotency_key` in the body. Confirm the final field names and body versus header placement. Requester-scoped reuse rejection applies regardless of payload equality. | kssk3 with server and frontend owners |
| Dossier and errors | `queued`, `processing`, `needs_review`, `failed`, `completed` plus a publication status. Confirm the exact payload shape and authentication method. Decision 195 fixes `403` for lack of access and `404` for a missing dossier. | kssk3 with server and frontend owners |
| Graph runner handoff | Synthetic input and normalized progress snapshots, with the same `thread_id` throughout. Confirm runner signature, checkpoint/resume boundary, exposed fields and error semantics. | kssk3 with server owner |
| Hold and publication | Confirm the Notion test database, live card lookup, the method for checking an administrator's identity and permission, and any notification recipients. The fixtures do not pick real recipients or an approval transport. | kssk3 with server owner |
| Compensation and scoring | Confirm `band.min/max`, level vs verified-year mapping, currency and pay-period handling. The sample uses annual KRW, a fictional mid-level range of 50–60 million under v1 and 50–65 million under v2, and a fictional exception clause. Confirm the first case's rubric and disallowed conclusions before use as grading criteria. | kssk3 with MCP and evaluation owners |

The `held` GET uses only the frozen evidence. `admin-approved-published` follows that hold after a synthetic administrator approval. `publication-pending`, `published` and `publication-failed` refer to the separate supplemental run with a new policy clause. A failed graph run is shown independently. The first case's `expectedMockPublishRequests` counts final cards only. `expectedMockApprovalCardRequests` counts approval cards. The fixture records expected results. No model, database or Notion call was made, and the `.example` URLs are placeholders.

Sources: [project plan](../PLAN.md), [learning handoff](../handoff.md), [scope](../scope-hr-langgraph.md), [server plan](../../backend/SERVER_PLAN.md), [frontend plan](../../frontend/PLAN.md), [MCP plan](../../mcp/PLAN.md).
