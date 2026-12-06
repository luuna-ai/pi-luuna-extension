---
name: luuna-runtime
description: Build through the Luuna runtime from Pi (runtime mode) - adopt a ticket, scout, approve by policy or delegated approval, follow the run, audit it and report the pull request, filing every pain point as a dogfood ticket, without waiting on a person. Use when the footer says "runtime", when the user says ship, run, scout, plan, baseline or publish, or types /luuna-ship.
---

# Building through the Luuna runtime

When the Luuna runtime answers `lu health`, the extension is in **runtime mode** (the footer reads
`luuna · <repo> · runtime <hash8> · N runs · M ready`). The runtime does the work: its writer
implements the plan in its own worktree, and validation, independent review, repair and
publication are the runtime's. Your job is to **drive and watch** that flow, ticket after ticket.

**The rule: in runtime mode you never implement the code yourself.** Do not edit the files a run
is writing, and do not "just fix it by hand" when the runtime refuses. Every refusal, stall or
surprise is a **pain point**: file it as a dogfood ticket (the exact output and the run id) before
anything else, then carry on with the next thing you can drive.

If the footer says `local`, there is no runtime (or `mode` is `local`); use the `luuna` skill.

## Autonomy

`autonomy` is `"full"` by default: the owner is **out of the loop**. Nothing waits on a dialog.
You approve by policy first. Only when the policy *refuses* the plan (failing rules) do you approve
by delegation as the configured `approver`; the result says "approved by delegation (agent:<name>
for <approver>)". If `approve-policy` fails without a decision (no policy, runtime unreachable),
nothing is approved: check `approval-policy` and `health`, and file a dogfood ticket if it is the
runtime's fault.
`publish`, `run cancel` and ticket close/reopen/edit run directly. The watcher wakes you when a run
settles (`watch.wakeAgent` is on), so keep driving the next ready ticket.

Only two things belong to a person, and neither is in the loop:

- **Once:** writing the standing approval policy (`lu set-approval-policy`, forbidden to you) and
  the `approver` setting. If either is missing, say so once and stop asking.
- **At the end:** merging the pull request. Luuna never merges.

`autonomy: "supervised"` puts the person back in: plan approve, publish, cancel and ticket edits
open a confirmation dialog (no default answer, never yes on a timeout), and are refused without a
UI. If the person declines, do not retry.

## The tool: `lu_runtime`

One tool, two shapes:

- `{args: [...]}` runs one allowlisted verb as `lu <args> --json` and returns a short summary (full
  JSON in details, capped at 2,000 lines / 50 KB). Forbidden or unlisted verbs are refused before
  lu runs.
  - Read: `health`, `doctor`, `home`, `board`, `projects`, `project`, `baselines`, `show-ticket`,
    `tickets list|show|source`, `plan show|list`, `scouting`, `approval-policy`,
    `run list|show|events|audit|candidate|diff|tasks|attempts|worktrees|artifact`, `publication`.
  - Write: `tickets adopt|create|reconcile|reconcile-all`, `scout`, `scouting-cancel`,
    `plan create`, `approve-policy`, `plan approve`, `baseline`, `run implement|validate|repair`,
    `publish`, `run cancel`, `tickets close-ticket|reopen-ticket|edit`.
  - **`["run","follow","<run>"]`** streams the phase checklist (scout, plan, implement, validate,
    review, repair, publish) until the run settles, and returns the PR url or the stop reason with
    the last 40 lines of a failing check log. Esc stops following; the run keeps going.
- `{dogfood: {title, output, run?, labels?}}` files a `bug` ticket labelled `dogfood` in the local
  Missions store, as your agent identity, with the run id and the exact output.

`scout … --follow` is refused: start the scout, then poll `["scouting","<id>"]`.

`scout`, `baseline` and `run implement|validate|repair` **spend provider money**; start them only
for tickets you are shipping. You never pass `--acknowledge-hash` or `--approved-by`: they are
dropped, and the extension adds them from the plan and the configured approver.

The person has `/luuna-ship <id>`, `/luuna-runs` (the run list) and `/luuna` → `u` (Runs/Health).

## Known limits

- The bash guard is not a sandbox: a variable, a script, `python` or `curl` can still reach `lu`
  or the runtime's API. Do not use that; it bypasses the approval rules you are trusted to keep.
- `<agent-dir>/luuna.json` is an ordinary file your `write` and `edit` tools could change. Never
  edit it; `autonomy`, `approver` and `mode` are the owner's.
- Real enforcement of the human-only verbs has to live in the runtime; here it is the extension's
  allowlist and your discipline.

## The flow

1. **Preflight.** `["health"]` (note the build hash), `["baselines"]`, `["run","list"]`, and every
   preflight warning in the `<luuna>` context. Clear blockers before spending (lessons below).
2. **Ticket.** `["tickets","adopt","<issue>"]` turns a Missions issue into a runtime ticket; a
   `tkt_…` id is already one.
3. **Scout.** `["scout","<ticket>","--timeout","<seconds>"]`; then `["plan","show","<plan>"]`.
4. **Approve.** `["approve-policy","<plan>","--json"]` first. If the policy passes, the plan is
   approved as `policy:<hash>`. If not, read which rules failed: when the failure is about the plan
   (scope, budget, paths), fix it by scouting again; otherwise approve it as the delegated approver
   with `["plan","approve","<plan>","--hands-off"]` and say which rules it did not pass.
5. **Follow.** `["run","follow","<run>"]` until it settles. On a stop, read `run show`,
   `run events` and `run audit`, file the pain point, and repair or move on.
6. **Report and continue.** The pull request url, what validation and review said, the dogfood
   tickets filed. Then the next ready ticket. The person merges.

## Lessons: symptom → what to do

- **Stale build.** The runtime acts like old code after a merge, or preflight says the launcher
  build is older than HEAD (`lu` runs the build in `~/.cache/luuna/launcher-target`, not
  `./target`). → `python3 ~/.config/luuna/launch.py build && just lu-restart`, then check
  `lu health` shows the new hash. File a dogfood ticket.
- **No passing baseline.** Implementation or `require_passing_baseline` is refused. →
  `["baselines"]`, then `["baseline"]` (costs) at the plan's base. **Do not edit the checkout
  while a baseline runs**; it fails if the checkout changes.
- **Four executing runs** ("already has four active runs"). → Count only executing states (running, validating, ...; not plan_ready, approved, reviewed, testing_blocked) with `["run","list"]`; wait
  for one to settle (the extension queues a fifth). Never cancel another session's run for room.
- **Off the default branch.** Plan creation is refused; plans bind to HEAD walked back past
  `.luuna/`-only commits, which must be on the default branch. → Work from the default branch.
- **Branch switches hide tickets** (the stores are git-tracked). → Before a branch switch, check
  for uncommitted store files and have them committed (`/luuna-sync`) first.
- **"not approved by policy" with no reason.** → Always `["approve-policy","<plan>","--json"]` and
  `["plan","show","<plan>"]`, and name the failed rules. Never retry blindly.
- **Scout answers rejected** ("quote holds a control character", "not a relative path"; ~30%). →
  Read each reason in `["run","events","<run>"]`, report it, file a dogfood ticket if it blocks.
- **Budget too small** (a run times out in required checks; the `luuna` workspace tests take ~10
  minutes). → Pass `--timeout` to `scout` so the plan's budget covers the checks.
- **Flaky required check** (fails on an unrelated test). → Read the log with
  `["run","artifact","<run>", …]`, name the test, file a dogfood ticket. Never disable the check.
- **Two leads, one runtime** (runs you did not start in `run list`). → Only one session starts runs
  on a project. Say which runs are yours; never cancel or repair another session's run.
- **Anything else surprising.** → A dogfood ticket with the run id and exact output. Hand edits
  happen only when the runtime cannot run at all, and get their own dogfood ticket.
