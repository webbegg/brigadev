# Primitives

The reusable building blocks brigadev is made of.
A new feature arranges these blocks instead of adding a second store, runner, or gate beside one of them.
Each block has one owner: change its behavior there, and read its state through its entry points.
This page names what exists today; the linked reference pages hold the details.

| Block | Use it to |
| --- | --- |
| Evidence gate | Record check runs and decide whether a branch may open a pull request. |
| Guard | Ask, block, or allow a tool call before it runs. |
| Subagent run | Run one focused agent in its own Pi process and return its result. |
| Workflow | Turn a day-to-day request into a composed prompt from a file. |
| Feature document and plan receipts | Track multi-session work and approve one exact version of a plan. |
| Risk map | Classify a branch's changed paths into a review tier and lenses. |
| Profiles | Pick the model and thinking level of the orchestrator and each agent. |
| Check | Run the project's tests with a small result and record the run. |
| Bus | Publish workflow state to whatever shows it, outbound only. |

## Evidence gate

Purpose: every check run is recorded against the content tree it ran on, and the pull request gate reads those records.
Owner: `lib/evidence.ts` for the log, `lib/pr-gate.ts` for the decision.
Entry points: `extensions/evidence.ts` records finished check commands, and `extensions/guard.ts` asks the gate before `gh pr create`.
Storage: `<repo docs>/evidence/<branch>.jsonl`, never inside the project.
Details: [evidence-gate.md](evidence-gate.md).

## Guard

Purpose: destructive, publish, privileged, and dependency commands ask, and writes outside the project or the allowed edit surfaces are blocked.
Owner: `lib/guard-rules.ts` and `lib/permission-policy.ts` hold the decisions as pure functions.
Entry points: `extensions/guard.ts` reads the facts and acts on each tool call; subagents load it too.
Details: [safety.md](safety.md).

## Subagent run

Purpose: one agent runs in its own `pi --mode json` process with its own context, model, tools, and structured output.
Owner: `lib/delegation.ts` admits a launch and builds the child's task, and `lib/child-run.ts` runs the process.
Entry points: the `subagent` tool in `extensions/subagents.ts`, through `lib/subagent-launch.ts`.
Agents: `assets/agents/*.md`, with their output schemas beside them.
Details: [subagents.md](subagents.md).

## Workflow

Purpose: a markdown file with questions and a prompt body becomes the request the orchestrator receives.
Owner: `lib/workflows.ts` loads and validates the files, and `lib/workflow-run.ts` asks the questions and composes the request.
Entry points: `extensions/workflow-menu.ts` (`/brigadev:start`, alt+w).
Files: `assets/workflows/*.md`, overridden by the user's and the repository's own workflow folders.

## Feature document and plan receipts

Purpose: multi-session work lives in one document whose specs, tasks, and log subagents read by reference.
Owner: `lib/plan-gate.ts` holds the ready gate and the `Approved:` receipt, and `lib/plan-review.ts` records the `Reviewed:` receipt.
Entry points: `extensions/plan-ready.ts` (`/brigadev:ready`) and the `brigadev-plan-review` agent through the `subagent` tool.
Storage: `<repo docs>/tasks/<feature>.md`, resolved by `lib/repo-docs.ts`.
Rules: `assets/odd-tracking.md`.

## Risk map

Purpose: the branch's changed paths give a tier (T0, T1, T2) and the review lenses that fit.
Owner: `lib/risk-map.ts`.
Entry points: the `check` risk line and the pull request gate; `brigadev.json` `risk` adds globs and never removes one.
Details: [configuration.md](configuration.md#review-tiers).

## Profiles

Purpose: named presets map the orchestrator, each agent, a prefix glob, or `*` to a model and thinking level.
Owner: `lib/model-routing.ts` for the routing, `lib/profiles-store.ts` for the file and the session binding.
Entry points: `extensions/profiles.ts` (`/brigadev:profile`) and the subagent launch, which resolves each agent's route.

## Check

Purpose: the project's tests run with their real exit code, and the model gets counts and the failing tail instead of the full output.
Owner: `lib/check.ts`.
Entry points: the `check` tool in `extensions/check.ts`, which records each run in the evidence log.

## Bus

Purpose: typed `brigadev:*` channels publish full snapshots of workflow state to the views and add-ons that show it.
Owner: `lib/bus.ts`.
Entry points: the extensions that produce state publish on it, and adapters such as `lib/dashboard-adapter.ts` read it.
Rule: the bus is outbound only, so nothing on it changes what the harness does.
