# Self-evolving: the sentinel, the coach and the autonomy mirror (v0.5.0)

Status: design, 2026-12-06. This is the owner's request on top of v0.4.0's runtime mode. The extension must keep improving itself and the system around it. Every solvable problem becomes a ticket in the repository that owns it. A second agent watches how the owner works and where the development cycle has gaps. The owner's autonomy model ("My dream of Luuna", Luuna ADRs 0106–0108) is honoured from Pi.

Luuna's runtime owns the steward, the manager and `luuna-autonomy/1` (ADRs 0106, 0107). This extension is the **Pi client of the orchestrator role** (ADR 0108). It never invents authority the runtime does not grant, and it adopts each runtime feature the moment it exists.

## 1. The sentinel: every solvable issue becomes a routed ticket

The sentinel watches events in the Pi session. It takes the problem cases from each of these:

- `tool_result` errors and `isError` results;
- `lu_runtime` refusals;
- runtime stop events, such as `workflow.hands_off_stopped`, a failed validation, or a `needs-human` label;
- stalls, where a run makes no progress past a threshold;
- the extension's own exceptions.

For each problem it does the following.

1. **Classifies the issue and decides who owns it:**

   | Owner | Signals | Ticket goes to |
   | --- | --- | --- |
   | `luuna` (runtime and `lu`) | runtime refusals, `lu` errors, runtime event failures, wrong runtime hints | `lu tickets create luuna --label dogfood,runtime` (a runtime ticket, so the steward picks it up) |
   | `pi-luuna-extension` (this extension) | the extension's exceptions, rendering or parsing failures, allowlist or usage gaps, a refusal the extension should have handled | the extension's own project: `lu tickets create pi-luuna-extension --label dogfood`. If that project is not registered, its local store. |
   | the current project | checks, tests or build failing for project reasons; a missing manifest recipe | the current project's runtime ticket, labelled `dogfood` |
   | unknown | anything else | the current project, labelled `dogfood,triage` |

2. **Dedupes.** It computes a fingerprint: the owner, the verb or source, and the normalised message with ids, numbers, paths and timestamps stripped. It keeps a private ledger of fingerprints at `<agent-dir>/luuna/sentinel.jsonl`, and searches the owner's open tickets (`tickets list` / `tickets search`) for the same fingerprint. If the same issue is already open, it adds an occurrence to the ledger and does not file a new ticket.
3. **Rate-limits** to at most N new tickets per hour (`sentinel.maxPerHour`, default 6). Above the cap, issues stay in the ledger.
4. **Writes the ticket so it can be acted on.** The title is a symptom. The body has the exact output (truncated, credentials redacted), the run id, the command, the build hash, the extension version and the steps to reproduce. The owning team's steward can then take it with no human.
5. **Never files about the owner.** Coaching notes are private (see section 2).

The model can still file a ticket on purpose with `lu_runtime {dogfood}`. That call goes through the same routing and dedupe.

## 2. The coach: a second agent that watches how the owner works

The coach is opt-in, with `coach.enabled`, which is on by default for the owner's global settings only. It runs in the background after a session ends, and on `/luuna-coach`.

- **Input.** The coach reads the session branch: the owner's messages, the agent's tool calls and results, and their timings and costs. The data never leaves the machine except through the owner's own configured model provider, the same one Pi already uses.
- **The second agent.** The coach is a separate, cheap model call with its own prompt, `luuna-coach` in Beacon (ADR 0108's skill store). It never sees credentials, and it receives a compact digest of the session, never the raw transcript. Its output is structured JSON:
  - `owner`: the owner's own areas of improvement, such as how they phrase requests, decisions they deferred, repeated manual steps, context they had to repeat, and where they waited on the agent. Each item has one concrete suggestion.
  - `gaps`: gaps in the development cycle, such as a manual step the system should do, a missing check, a slow loop, an unclear message, or a missing ticket. Each gap names an owner from the sentinel's table.
  - `wins`: what went well, so the owner sees progress.
- **Privacy.**
  - `owner` items stay private. They go to `<agent-dir>/luuna/coach/<date>.md`, plus an optional link into the owner's notes vault (`lu links`).
  - They are never committed, never sent as tickets, and never written to a repository.
  - `gaps` become tickets through the sentinel's routing and dedupe, labelled `coach`.
- **Pacing.** The coach runs at most once per session and once per day per project. Its digest is shown once, at the next session start, as a short card that `/luuna-coach` expands.

## 3. The autonomy mirror

> **Update (luuna-e9, 2026-12-06):** the runtime's `luuna-autonomy/1` (ADR 0106 and 0107) ships in Luuna's next PR, tickets `ccf35270` (the setting) and `a312a389` (the confirm inbox). Until it lands, the Pi side is a thin view. Its temporary fallback in the global `luuna.json` uses the ADR's own snake_case field names, such as `level`, `max_concurrent`, `max_cycles_per_ticket`, `daily_spend_cap`, `question_digest` and `quiet_hours`, so switching to the runtime route is trivial. The pause after three failed cycles is fixed by the ADR, not a setting. Labels are `dogfood` plus an area: `runtime`, `tui`, `missions` or `pi-extension`. A fingerprint is never filed twice; a repeat becomes a comment on the existing ticket. The camelCase table below is superseded by those names.

The source of truth is the runtime's `luuna-autonomy/1` (ADR 0106/0107) once `lu autonomy` exists. The extension detects that verb. While it is missing, it reads a local mirror with the same fields from the owner's global `luuna.json`. Only a person writes either.

| Field | Values | Default |
| --- | --- | --- |
| `autonomy.level` | `off` · `ask` · `propose` · `run` | `run` for the owner's projects in scope, `ask` otherwise |
| `autonomy.projects` | project → level (per-project trust; a project file may only lower its own level) | `{}` |
| `autonomy.attemptsPerTicket` | 1–5 | 3 |
| `autonomy.failedCyclesBeforePause` | 1–5 | 3 |
| `autonomy.concurrentRuns` | 1–4 | 1 |
| `autonomy.dailySpendCap` | dollars per day, or none | none |
| `autonomy.digest` | `immediately` · `twice-daily` · `daily` | `twice-daily` |
| `autonomy.quietHours` | `"HH:MM-HH:MM"` | none |

What each level allows:

- `off`: `lu_runtime` is read-only and the watcher shows state only.
- `ask`: read-only. The agent explains state and lists decisions, and starts nothing.
- `propose`: the agent may adopt, scout and create plans. Every approval, publish or cancel needs the owner (the v0.4 dialog, which is `supervised`).
- `run`: the v0.4 `full` behaviour, within the caps. Policy approval comes first, then delegation as the `approver`.

The old v0.4 values are aliases: `full` means `run` and `supervised` means `propose`.

The extension enforces these limits before calling `lu`:

- **Caps:** attempts per ticket, concurrent runs (beside the runtime's 4-run cap) and the daily spend. Spend is summed from the runs this owner started today, using each run's `usage.cost_usd`.
- **Failure streak:** after `failedCyclesBeforePause` failed cycles in a row, the agent pauses itself, files a ticket and tells the owner why.
- **Quiet hours:** inside them, no notifications are shown; they are queued for the digest.

Commands, typed by the owner only:

- `/luuna-pause [--cancel-running]`: the kill switch. It uses `lu autonomy pause --cancel-running` when the runtime has it. Otherwise it sets a local pause and cancels every executing run of this project with `run cancel`.
- `/luuna-resume`.
- `/luuna-today`: one screen showing what it did today, what it is waiting on and what it wants from the owner, built from runtime events and the sentinel and coach ledgers. It also renders the runtime's `manager.digest` events when they exist.

Every change to the mirror settings is written to `<agent-dir>/luuna/autonomy-log.jsonl` (who changed what, and when), and `/luuna-today` shows that log.

## 4. The orchestrator skill in Pi

ADR 0108 says the `luuna-orchestrator` skill is versioned in Luuna's prompt store and that a Pi export will follow. Until then, `/luuna-orchestrator` (and session start in runtime mode, if `orchestrator.autoload` is set) reads the current version with `lu prompts skill read luuna-orchestrator SKILL.md`. That command runs in the Luuna repository's prompt store, at the path recorded in `runtime.json`. The skill is injected as context, and the repository's `orchestrator` memory domain is primed with `lu memory prime orchestrator`. Pi then behaves like the orchestrator the owner used in Claude Code.

## Out of scope here

The following stay in Luuna's runtime (luuna-e9's ADRs 0106–0108):

- the steward, the manager, the runtime's digest events, `lu ask`, `lu watch-app`;
- the human-only enforcement of policy and autonomy writes (ticket-7512235b).
