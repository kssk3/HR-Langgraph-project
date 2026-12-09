# Scope for HR LangGraph contracts and evaluation

Version 1 — 2026-12-09 — Status: Draft — waiting for approval

## Problem

The recruitment reviewer needs a decision they can trace to the résumé, compensation rules and reviewers’ stated reasons. kssk3 is using one backend developer role and synthetic applications to learn LangGraph in TypeScript and measure what changes after peer review and reconciliation, which requires matching module contracts and pre-agreed expected results. [Project plan](PLAN.md) · [Learning handoff](handoff.md)

## In scope

- Versioned examples for the screening POST, dossier GET, compensation MCP tool and graph-runner handoff. Capture request-key behavior, lookup authorization, held and failed runs, and the difference between a saved decision and confirmed publication.
- Six synthetic cases with expected branches, required evidence and disallowed conclusions. Include the scoring sheet for independent review aggregation versus peer review and reconciliation. Pin evidence and both initial reviews for the main comparison. Record any run that retrieves new evidence separately.
- A branch and path ownership record tied to the approved contract revision. Record the integration branch, merge order, affected checks, integrated commits and task worktree cleanup conditions.

## Out of scope

- Graph state, nodes, reducers, reconciliation rules in code, role prompts and learning tests are kssk3’s hands-on work. The scope role supplies examples and expected results.
- Server, frontend and MCP implementation, and live-service setup, belong to their implementation plans. Real applicants, additional roles and the separate policy-document repository are outside this first release. [Learning handoff](handoff.md) · [Server plan](../backend/SERVER_PLAN.md)

## Done when

1. The approved contract revision contains both HTTP examples, the MCP example, the graph-runner handoff and all six cases. Each case has an expected branch or outcome, required evidence and a disallowed conclusion.
2. The two runs use the same saved evidence, initial reviews and versioned settings, with a mock publisher. The results identify the branch, evidence and any change in reviewer opinion per case. A separate test-service record shows a synthetic Drive PDF produced exactly one readable Notion card with three interview questions even when the request is replayed. It also records PostgreSQL restart recovery and the Langfuse trace.
3. Each task branch has a conflict-free merge preview against the then-current integration tip and passing affected checks on the resulting candidate. A task worktree is removed only after its changes are verified in the integration branch and uncommitted or untracked work is cleared or preserved. Record the resulting commit and confirm removal in the worktree list.

## First deliverable

One versioned reference case in `docs/` for a technically qualified candidate asking above the test band. Include the synthetic input, fixed initial reviews, policy rule and version, expected reconciliation request and evidence required to close or hold it. This checks whether the graph, server and scoring sheet interpret the same evidence consistently. Date to agree. [Project plan](PLAN.md#6-구현-순서와-단계별-완료-기준)

## Risks and responses

- **Missing shared base.** If approved examples are still untracked, put the agreed files in the common base with authorization before creating task worktrees. The current checked-in tree contains only `README.md`.
- **Competing backend edits.** If graph and server work overlaps on configuration or the lockfile, agree on an editor before parallel work. Preview merges against the current integration tip and rerun affected producer and consumer checks. [Server plan](../backend/SERVER_PLAN.md#branches-integration-and-cleanup)
- **Ambiguous holds or duplicate publication.** If two reconciliation rounds leave an open disagreement or a publish response is lost, use the agreed held-case contract and reconcile the publication key before retrying. Keep publication pending if creation cannot be established. [Project plan](PLAN.md)

## Decisions needed

- kssk3 approves the scope and expected branches. Keep the proposed `needs_review` record in PostgreSQL with zero final cards, or define a distinct held Notion card if the assignment requires it. Decide before finalizing the sixth case and the publication contract.
- kssk3 and the affected API owners agree on exact JSON fields, request-key scope, lookup errors and the graph runner’s progress and terminal states before implementation branches consume the examples. kssk3 chooses the integration branch and designates its operator before worktrees are created.

## Owners and assumptions

Scope Writer owns the contract examples, expected results and evidence checklist. kssk3 owns the screening graph and prompts and confirms the rubric. The integration operator is unassigned. `docs/scope-evaluation` is a proposed task branch for this role after approval. Proposed sequence is shared contract, parallel work on separate paths where useful, mock-based checks, integration checks, then verified worktree cleanup. The implementation deadline and external service availability are to agree or verify.
