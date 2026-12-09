# Evidence verification and B comparison plan

Draft for the HR LangGraph mini project, 2026-12-09 (KST).

## Ownership and handoff

Research Desk owns source verification, reproducibility checks for the B comparison, and interpretation of its results. The proposed branch is `docs/research-evidence`. This draft lives at `docs/EVIDENCE_PLAN.md`. Proposed later outputs are a source register and comparison record under `docs/evaluation/`.

Scope Writer supplies the versioned interface examples and expected outcomes. kssk3 confirms the expected outcomes and writes the graph and prompts. Research Desk checks the examples against their source evidence and reviews the observed outputs against the agreed expectations. The server and tool owners supply execution records for checks that use their modules. [Project plan](PLAN.md) · [Handoff](handoff.md) · [Scope draft](scope-hr-langgraph.md) · [Server plan](../backend/SERVER_PLAN.md)

## Work and acceptance

| Order | Work | Evidence to hand off |
| --- | --- | --- |
| 1. Verify source material | Read the assignment text and diagram if available. Check the source for the selected NCS competency, the reuse terms of any parsing dataset the team uses, and any paper cited to justify the comparison method. Check the dataset's scope and which fields it can substantiate. | A source register with title, publisher, publication date if shown, access date, version or location in the source, what it supports, and relevant reuse terms. The first trial can use team-authored synthetic files and a fictional pay policy. |
| 2. Review the first reference case | Use Scope Writer's case of a candidate who meets the technical requirements and asks above the fictional band. Check the résumé page or section, exact policy rule and version, both initial reviews, expected request for a policy recheck, and evidence needed for agreement or a hold. | An annotated review of the case for kssk3 and Scope Writer. Every expected transition has a traceable basis. Each unsupported conclusion is identifiable, including an automatic rejection based on pay alone. |
| 3. Check the matched comparison | For each of the six agreed cases, compare one aggregation of independent reviews with peer review and reconciliation. Check that each pair shares the same case, saved evidence, rubric, model settings, prompt versions, initial review outputs, and consensus criteria. Use the mock publisher. Record the evidence available to each run and when each item was read. | A row per case and execution mode with the expected and observed branch, changes in reviewer opinion, evidence and rule IDs, remaining issues, and the result of each scoring criterion. Save the input and initial review references so a teammate can repeat the comparison. |
| 4. Review the resulting claims | Count supported decisions, missed disagreements, disagreements closed without evidence, correct reconciliation or holds, and links from interview questions to evidence or an item to verify. Record calls, time and tokens separately when measured. | A case-level report of improvements, regressions and unchanged outcomes. Separate records identify fixed responses, live model runs, and actual test-service results. Claim a service outcome only from an observed record, such as a Notion readback or a restart trace. |

The main comparison should give both approaches the same evidence. When a case retrieves a policy clause or another fact available to only one approach, including the policy recheck case when it introduces a new clause, record that run as a separate end-to-end check. The matched comparison measures the combined effect of peer review and reconciliation. Use case-level results to explain which evidence changed a decision, including a decision that stayed correct in both modes. Treat agreement rate as a secondary metric.

The local plan reports a difference between the assignment text and the diagram on publication after two unsuccessful reconciliation rounds. Use `needs_review` and zero final Notion cards as the documented provisional expectation. Mark the source interpretation open until the assignment and team decision are confirmed. [Project plan](PLAN.md#4-langgraph-실행-순서와-재심의-분기)

## Branches, worktrees, and integration

1. Put the approved shared plans and interface examples in a common Git commit before branches rely on them. At planning time, `main` was at `b566928`, and the relevant Markdown files were untracked. New worktrees will start from committed files. The team chooses the integration branch and its operator.
2. Use the proposed research branch for the source register and evaluation records. Source review can overlap with module work. Create a separate worktree for this branch only if the work actually overlaps. Keep shared examples in Scope Writer's ownership. Merge the contract revision first, then the affected module work in dependency order, then the integrated comparison record. Review notes and source work can start as soon as their inputs are available.
3. Before each task branch is integrated, preview it against the current integration tip with `git merge-tree --write-tree <integration-tip> <task-tip>`. Check the merge result for file conflicts and check the combined candidate for contract differences. For Research Desk, recheck the source links, shared case IDs, status meanings, fixed comparison inputs, and any score that depends on a changed output. The implementation owners run their affected build, test and interface checks. Record branch tips, the tested candidate, and the results.
4. After the task changes are confirmed in the integration branch, verify that its worktree is clean and that any unpublished evidence has been preserved. The integration operator then removes the completed task worktree without force and verifies the remaining worktrees with `git worktree list`.

The completion point for the current request is this local plan. Source and dataset verification, experimental runs, live-service checks, and Git integration belong to later work.
