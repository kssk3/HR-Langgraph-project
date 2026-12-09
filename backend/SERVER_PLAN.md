# Fastify server and data reliability plan

Status: planning only. Earth owns the proposed server and integration scope. The first dependency is a shared request, response, and graph handoff example agreed with kssk3 and the HTTP consumers. [Project plan](../docs/PLAN.md) · [Handoff](../docs/handoff.md)

## Ownership and paths

| Owner | Proposed paths | Handoff |
| --- | --- | --- |
| Earth, server and data | `backend/src/server/`, `backend/src/persistence/`, `backend/src/adapters/`, `backend/test/server/`, server migrations and backend package/runtime configuration | Documented API behavior, a fake graph runner, setup and verification commands, and a traceable live test result after integration |
| kssk3, screening behavior | Reserve `backend/src/graph/` and `backend/src/prompts/`. Align these paths and graph test locations with `backend/ROADMAP.md` when it exists. | Runnable graph entry point, expected progress and final state, and the meaning of failed or held runs |

The server validates requests, stores jobs, runs the supplied graph with its `thread_id`, and exposes status. It uses the graph's recorded decision, questions and branch outcomes. kssk3 owns graph state, nodes, edges, reducers, prompts, tool-call timing and learning tests. Backend, frontend and the compensation MCP server run independently. HTTP and MCP examples in `docs/` connect them.

## Implementation order and evidence

| Step | Input and work | Evidence to hand off |
| --- | --- | --- |
| 1. Agree the boundary | Use the project plan and handoff to align JSON field names, validation and error responses, request key scope, dossier permissions, and polling statuses. Agree on the graph input, `thread_id`, progress and final state, and error semantics with kssk3. | Shared request and response examples for accepted, processing, held, failed and published runs. Define what the API returns for a missing or unauthorized dossier. |
| 2. Build the smallest server slice | With a fake graph runner and a separate test PostgreSQL database, start Fastify, validate configuration and JSON, persist `POST /v1/candidate/screen` before returning `202`, and serve `GET /v1/candidate/{thread_id}/dossier`. Start with a synthetic run that reaches a decision and returns three questions. | One accepted POST and a GET for the same `thread_id`, with the agreed JSON examples and a stored job. Check invalid input, lookup access and an unavailable database. Hand the examples to the frontend owner for mock API checks. |
| 3. Resume and deduplicate | Add a database-backed job runner and initialize `PostgresSaver`. Persist the accepted job, graph checkpoints and publication state separately. Connect the user's graph at the agreed runner boundary when ready. | Concurrent requests with the same key and content return one `thread_id` and leave one job. Reusing the key for a different payload returns a conflict. Stop the process after a known checkpoint, restart against the same DB and verify that the same thread resumes with a single record for the affected round. Check that the same job cannot be run concurrently by two workers. |
| 4. Connect external tools | Connect Google Drive, compensation and Notion through their MCP adapters. Pin applicable policy and role prompt versions for each run. Pass the run context to kssk3’s runner, which owns Langfuse prompt lookup and trace emission. | Read a synthetic PDF from test Drive, get a versioned compensation result, and read back the generated page in test Notion. Check the corresponding sanitized trace and run the publication-response-loss case described below. Record actual protocol versions, tool names and confirmed read/write permissions. |
| 5. Complete the B comparison handoff | Run the first project case: the candidate meets the technical requirements and asks above the compensation band. Give both comparison paths the same evidence, settings and initial reviews. Use a fake publisher for the comparison. | A case record with the input and version IDs, initial reviews, what changed during peer review or reconciliation, the final branch, and the evidence behind it. Record runs using fixed responses, the real model and live external services as separate evidence. |

### Failure and recovery cases

- **Duplicate intake.** Propose an atomic insert guarded by a database uniqueness constraint on the agreed request-key scope. Compare the validated request with the original on replay. The DB constraints prevent two simultaneous requests from both creating a job. A persisted queued job enables recovery if the process exits after intake and before execution.
- **Checkpoint restart.** Each runner claims a job from PostgreSQL before invoking the graph and prevents overlapping execution for the same thread. Confirm with kssk3 which checkpoint is resumable and how replayed work avoids duplicating round IDs. Run one restart before execution and one after a known checkpoint. A successful PostgreSQL connection alone proves connectivity.
- **Publication response lost.** Use the agreed `thread_id` and decision-version key, with one local publication attempt in flight per key. If Notion may have created a card, look up that key and reuse the confirmed page ID and URL. Keep the attempt pending if lookup cannot establish what happened. Verify the case with a simulated lost response and record the actual lookup behavior in test Notion before claiming duplicate protection across a retry. Keep the saved decision available when publication is pending or failed.
- **Held or incomplete evidence.** The current plan proposes `needs_review` after two unsuccessful reconciliation attempts and zero final Notion cards. The compensation adapter preserves `unknown` and its reason for missing pay or unavailable policy. Confirm the held-publication rule as part of the shared contract. Test that a technical tool retry does not add a reconciliation round.

## Branches, integration and cleanup

1. Current checkout at planning time: `main` at `b566928`, with the Markdown under `docs/` untracked. Agree the shared contract and make its approved version available in a common Git base before creating implementation worktrees. Untracked files will not follow a branch into a new worktree.
2. Propose `feat/backend-server` for the server. When graph and server work overlaps, propose `feat/backend-graph` for kssk3 in a separate worktree and agree who edits shared backend configuration and the lockfile. Keep the fake runner in the server scope and integrate it before wiring the user-authored graph. Project-wide branch names and the integration branch remain team decisions.
3. Check each proposed merge against the current integration-branch tip before merging. Use a merge preview to detect content conflicts, then inspect the contract examples and shared configuration. On the integrated candidate, rerun the affected checks for server build and tests, HTTP consumer compatibility, and the synthetic graph/API path. When external adapters or storage are involved, check the relevant real service or restart case in its test environment. Record the tested commit and the outcome.
4. After integration, confirm the task branch's work is in the integration branch and its worktree has no unpublished changes or files to retain. Remove that task worktree without forcing removal. Check the worktree list again and record the integrated commit. Branch deletion follows a separate team decision.

## Open contract decisions

- Request key scope, exact JSON fields, authorization and error codes for intake and dossier lookup.
- Which graph fields the API exposes and how progress, a completed decision and an unconfirmed publication are represented.
- Whether a held case creates a distinct Notion card. The current project plan holds it in PostgreSQL.
- Exact versions and permissions of external tools, including whether the test Notion connection can reliably locate a page by its publication key.

Only local documentation and repository state were inspected during planning. All implementation checks and external service checks are pending.

## Stage 2 implementation and local checks

From `backend/`, run `npm ci && npm run build && npm test`. Tests start Fastify on a loopback port and run a native PostgreSQL 17 instance in a temporary directory under a non-root user. They require a supported native test platform, create their own `screening_test` database, and clean up the instance afterwards. For the shared examples, set `HR_HTTP_FIXTURE` and `HR_RUNNER_FIXTURE` to the paths of `http.v1.json` and `graph-runner.v1.json` and rerun `npm test`. The exact HTTP comparison covers the implemented provisional cases. The runner example verifies the completed state and three-question contract.

To start the synthetic API against an existing separate test database, set the variables in `.env.example` and run `npm start`. The server requires a loopback `DATABASE_URL` with a database name ending in `_test`, and `HR_SYNTHETIC_TOKEN` with at least 32 hex characters. Send the token as `Authorization: Bearer <token>`. The API binds only to `127.0.0.1` and creates its test jobs table at startup.

The synthetic slice uses the request body fields and error envelopes from the provisional examples. It scopes idempotency to the authenticated test identity. The sample authorization adapter, request key placement, and 403/404 distinction leave the operational decisions open. The in-process fake runner completes new jobs without publication. Processing after a process restart, checkpoints, production authorization, and real graph behavior are separate steps.
