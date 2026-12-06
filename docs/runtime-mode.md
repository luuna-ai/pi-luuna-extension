# Runtime mode: building with Luuna from Pi

Status: design for v0.4.0 (2026-12-06). The owner's goal is that Luuna is built *through* the Luuna runtime, and this extension is how a Pi agent does that. Up to v0.3.0 the extension refused the runtime ("local verbs only"). Local mode stays exactly as it was. Runtime mode is added beside it and becomes the default whenever the runtime answers.

## The flow the extension drives

A ticket goes from a Missions issue to a pull request, and the runtime does the work:

1. `lu tickets adopt <issue>` turns the issue into a runtime ticket. `lu tickets adopt all` adopts every open one.
2. `lu scout <ticket>` sends 1–4 read-only scouts, which propose the next plan revision.
3. If the project has a standing policy, the runtime evaluates it (`lu approve-policy <plan>`). A plan that passes is approved as `policy:<hash>` and driven hands-off.
4. Otherwise a **person** approves: `lu plan approve <plan> --acknowledge-hash <hash> --approved-by <name> --hands-off`.
5. The runtime's writer implements the plan in its own worktree. Validation, independent review and bounded repair follow, and then a pull request is published when the project's policy is `automatic_pr`.
6. The developer merges. Luuna never merges.

**Autonomy (the owner's direction, 2026-12-06).** The target is a system the owner does not need to attend. With `autonomy: "full"`, the default, nothing in the loop waits on a person:

- `approve-policy` is tried first.
- If the policy refuses, the agent narrows the plan and scouts again, or approves by delegation as the owner's configured `approver`.
- Publish, cancel and ticket close or edit run directly.
- The watcher wakes the agent when a run settles, so it keeps driving tickets.

Only two things stay with a person, and neither sits in the loop: writing the standing policy and the `approver` setting once, and merging pull requests (Luuna never merges). `autonomy: "supervised"` brings back the confirmation dialogs.

In runtime mode the agent's job is to drive and watch this flow, not to write the code itself. Every refusal, stall or surprise is a **pain point** and becomes a `dogfood` ticket.

## Lessons from building Luuna with Luuna (2026-12-06), which the extension must handle

Each lesson below is a check or a message, not a hope:

- **Stale build.** `lu` runs the launcher's build in `~/.cache/luuna/launcher-target`, not `./target`, so after a merge the running runtime can be stale. Show the build hash from `lu health`, and warn when the launcher binary is older than the checkout's HEAD commit. Fix: `python3 ~/.config/luuna/launch.py build && just lu-restart`.
- **Baseline gate.** Nothing is implemented without a passing baseline at the plan's base, and the policy rule `require_passing_baseline` needs one too. Show the latest baseline's state and commit, and offer to start one. A baseline that runs in the checkout fails if the checkout changes, so warn the agent not to edit while one runs.
- **Four executing runs.** The runtime refuses a fifth run ("already has four active runs"), but it counts only runs with a live executing task (queued, running, exploring, implementing, validating, reviewing), and it does not expose that count. The extension approximates it from the run states: runs waiting on a person or a next step (plan_ready, approved, reviewed, testing_blocked, discovered, paused) never count and never block. Queue a new run in the extension when about four are executing instead of failing.
- **Plan base.** Plans bind to the current base: HEAD walked back past `.luuna/`-only commits, which must be on the default branch. Plan creation is refused when the checkout is off the default branch, so warn about it first.
- **Branch switches hide tickets.** The stores are git-tracked, so tickets filed on one branch disappear when you switch to another. Warn before a branch switch while store files are uncommitted.
- **Policy refusals.** `lu scout --follow` printed "not approved by policy" with no reason. Always fetch the plan and the rule results (`lu approve-policy <plan> --json`) and show which rules failed.
- **Scout validation.** About 30% of scout answers were rejected ("quote holds a control character", "not a relative path"). Show each scout's reason from the run's events.
- **Budgets.** A plan's time budget must cover the required checks; the `luuna` workspace tests take about 10 minutes. Pass `--timeout` to `lu scout`.
- **Flaky required checks.** A flaky required check blocks every run. Show the failing test from the check log (`lu run artifact`) and suggest a dogfood ticket.
- **Two leads, one runtime.** Only one session should start runs on a project. Show which runs this session started and which ones others started.

## Architecture (v0.4.0)

| File | Owner | What |
|---|---|---|
| `src/runtime-client.ts` (new) | A | Finds and runs lu for runtime use. The launcher is allowed, and the environment keeps `LUUNA_URL` and token presence. Holds the verb allowlist and rules, and `health()`, `run()` and `follow()`. Also `test/runtime-client.test.ts` and `test/fake-runtime-lu.ts`, a fake lu that serves canned runtime JSON. |
| `src/lu.ts` | A | Only exports `runLu` with an `env` override. |
| `src/runtime-tools.ts` (new) | B | One model tool, `lu_runtime`, registered only in runtime mode (or when `mode` is `runtime` and the runtime is down, so it can say so): `{args}` runs an allowlisted verb (a summary plus JSON details); `{args:["run","follow",id]}` streams a phase checklist with `onUpdate` (Esc stops following, not the run); `{dogfood:{title,run?,output}}` files a pain-point ticket. `scout --follow` is refused; `scout` and `baseline` get a 10-minute timeout. Approval and publish gates. Renderers. Tests. |
| `src/runtime-watch.ts`, `src/runtime-workflow.ts` (new) | C | A background watcher, started in `session_start` and stopped in `session_shutdown`. It polls `lu run list --json` and `lu health --json`, sets a widget and status line, notifies when a run settles, and adds a result card with `pi.appendEntry` and `registerEntryRenderer` (the card notes a delegated approval). A follow-up message wakes the agent when a run settles (`watch.wakeAgent`, default true with `autonomy: "full"`, false with `"supervised"`). `stop()` rejects runs still queued by `enqueue`. `/luuna-ship <issue|ticket>` sends the agent the runtime workflow instructions. Tests. |
| `src/mode.ts` (new), `src/host.ts`, `src/settings.ts`, `extensions/luuna/index.ts` | D | Resolves the mode, `auto` by default: runtime when `lu health` is ok, local otherwise. The probe runs with `LUUNA_NO_AUTO_START=1` and a 5 s timeout, so it never starts the runtime; when the runtime is down the footer says "runtime down — start it with `just lu-start`". Decides which verb is allowed in which mode, and the bash guard allows allowlisted runtime verbs in runtime mode. Footer: `luuna · <repo> · runtime <hash8> · 2 runs · 3 ready`. Preflight warnings (stale build, no passing baseline, off the default branch, active-run count) go into the context and the status line. The `<luuna>` context section gains the runtime workflow. Wires in B and C. Tests. |
| `README.md`, `skills/`, `prompts/`, `CHANGELOG.md`, `package.json`, `src/dashboard*.ts` | E | Docs, a `luuna-runtime` skill with the lessons, a `/luuna-ship` prompt, a Runs/Health screen in `/luuna`, and version 0.4.0. |

### Interface, fixed by the lead

```ts
// src/runtime-client.ts
export type RuntimeVerbRule = {
  readOnly: boolean;
  costs?: boolean;        // spends provider money (scout, baseline, run implement/validate/repair)
  human?: "confirm";      // a person must confirm in the UI; refused without a UI
  forbidden?: string;     // never callable by the agent; the reason
};
export function runtimeRule(args: string[]): RuntimeVerbRule | undefined; // undefined = not allowlisted
export interface RuntimeClient {
  readonly bin: string | undefined;
  readonly problem: string | undefined;             // why the runtime is unusable, or undefined
  health(signal?: AbortSignal): Promise<RuntimeHealth | { error: string }>;
  run(args: string[], opts?: { signal?: AbortSignal; timeoutMs?: number }):
    Promise<{ ok: boolean; code: number; json?: unknown; stdout: string; stderr: string }>;
  follow(runId: string, onEvent: (e: RunEvent) => void,
         opts: { signal: AbortSignal; after?: number }): Promise<{ ended: boolean; lastSeq: number }>;
}
export type RuntimeHealth = { status: string; build_identity: string; pi_version?: string };
export type RunEvent = { seq: number; kind: string; at?: string; payload?: unknown };
export function createRuntimeClient(opts: { cwd: string; luBin?: string; env?: NodeJS.ProcessEnv }): RuntimeClient;
```

The allowlist:

- **Read-only:** `health`, `doctor`, `home`, `board`, `projects`, `project`, `baselines`, `show-ticket`, `tickets list|show|source`, `plan show|list`, `scouting`, `approval-policy`, `run list|show|events|audit|candidate|diff|tasks|attempts|worktrees|artifact|follow`, `publication`.
- **Writes the agent may call:** `tickets adopt`, `tickets create`, `tickets reconcile|reconcile-all`, `scout` (costs), `scouting-cancel`, `plan create`, `approve-policy` (the runtime evaluates the human's policy), `baseline` (costs), `run validate|repair` (costs), and `run implement` (costs; only for an approved plan).
- **Gated** (`human: "confirm"`). What the gate does depends on `autonomy`:
  - `"full"` (default): `publish`, `run cancel` and `tickets close-ticket|reopen-ticket|edit` run directly. `plan approve` runs `lu approve-policy <plan>` first; only when the policy refuses the plan (failing rules) does it approve by delegation, binding the plan's own hash and `--approved-by <approver>`. Any other approve-policy failure approves nothing. `lu plan approve` has no note flag, so the delegation is marked in the tool result and the run card, not in the runtime's record.
  - `"supervised"`: a person confirms each one. The `plan approve` dialog shows the plan, its hash and its budgets, and uses blockedKind "permission". It has no default answer and never says yes on a timeout. Without a UI the verb is refused.
  - In both modes the verb and plan id come from the same parser as the allowlist, so a leading global flag (`--project x plan approve …`) cannot skip the gate.
- **Forbidden:** `set-approval-policy` (only a person writes policy), `remove-project`, `confirm`, `register`, `trust-repo-config`, `repos exec|git-do`, `agent token`, `shutdown`, `migrate`, `set-store-mode`, and `lu` with no arguments.

### Rules for every builder

- **Local mode is unchanged.** `lu.ts`, `verbs.ts`, `tools.ts`, `bash.ts` and `workflow.ts` behave exactly as before.
- **No secrets in output.** Never print token values; report only whether they are present.
- **Bounded output.** Cap tool output at 50 KB or 2,000 lines, and say what was cut and how to get the rest.
- **Actionable errors.** Return errors the model can act on: `isError` plus the next command to run.
- **No timers in the factory.** Start them in `session_start`, stop them in `session_shutdown`, and pass the AbortSignal through.
- **RPC mode.** Every UI must also work as plain text, because widget component factories are no-ops there. Guard dialogs with `ctx.hasUI`.
- **Tests.** Run them against `test/fake-runtime-lu.ts`, never against the real runtime.
