# pi-luuna-extension

A [Pi](https://pi.dev) package that lets the agent build with Luuna inside Pi. It has two modes:

- **Runtime mode** (the default whenever the Luuna runtime answers `lu health`): the agent drives
  work *through* the runtime. A ticket is adopted, scouted, approved under the person's standing
  policy (otherwise, with `autonomy: "full"`, by delegation as the configured `approver`; with
  `"supervised"`, by the person in a dialog), implemented by the runtime's writer, validated,
  reviewed, repaired and published as a pull request. The agent drives and watches; it does not write the code, and every
  refusal or surprise becomes a `dogfood` ticket. The person merges.
- **Local mode** (no runtime, or `mode` set to `local`): tickets, project memory, prompts and intent
  through the `lu` CLI's **local** verbs on the repository's `.luuna/` folder, exactly as in v0.3.0.
  It never uses the runtime (the local server on 127.0.0.1:4242) or the desktop app.

## What it adds to Pi

| Piece | What it does |
|---|---|
| **Mode** | `auto` by default: runtime mode when `lu health` is ok, local mode otherwise. Set `mode` to `runtime` or `local` to choose (see [Runtime mode](#runtime-mode)). |
| **Runtime tool** `lu_runtime` (runtime mode only; it is not registered in local mode) | One tool: run an allowlisted runtime verb, follow a run until it settles (`run follow`), or file a pain point as a `dogfood` ticket. With `autonomy: "full"` (default) nothing waits on a person. |
| **Run watcher** (runtime mode) | Polls this project's runs in the background, shows a widget and status line, notifies when a run settles and adds a result card to the session. |
| **Tools** `lu_tickets`, `lu_memory`, `lu_prompts`, `lu_intent` | Run `lu <group> <verb> … --json` at the repository root and return lu's JSON. Only local verbs are offered. The agent always acts as its own `agent:<name>` identity. |
| **Trust gate** | Nothing runs `lu` until Pi trusts the project. An untrusted project gets no handshake, no context, no store guards and no memory on read; the `lu_*` tools and the commands refuse with a message. `lu_config` and `/luuna-config` still work. |
| **Context** | Before every user turn (also the first one after compaction), reloads one `<luuna>` section of the system prompt from disk: what `lu prime --budget 1800` and `lu intent prime --hook` print (workflow, ready tickets, memory index, the owner's intent). It is capped at 16,000 characters, with room kept for the intent. Pi only re-sends it when it changes. |
| **Guards** | Before `write`, `edit` and `bash`, asks lu's own guards (`lu tickets guard`, `lu memory hook`, `lu intent guard`) and blocks what they refuse, such as hand edits to `.luuna/missions/*.jsonl` or `.luuna/roots/human/`. |
| **Bash guard** | In runtime mode, allowlisted runtime verbs may run in bash; the forbidden ones never do. In local mode it blocks `lu` calls in bash that would start the runtime (`lu plan …`, `lu run …`, `lu tickets list`, …), `lu --component-verb`, a bare `lu`, and every `lu` verb that writes: the agent uses the `lu_*` tools for those. Help pages, `lu prime` and the read-only verbs of a store that exists still run. |
| **Memory on read** | When the agent reads a file with Atlas records anchored to it, the records are attached to the read result. |
| **Tool** `lu_config` | Read-only: audits AGENTS.md, CLAUDE.md, each store's `config.yaml`, the union-merge lines in `.gitattributes`, the Claude Code and Codex hooks, `.luuna/tui.json` and `.pi`, and names the command that fixes each finding. Works without `lu`. |
| **Footer** | `luuna · <repo> · runtime <hash8> · 2 runs · 3 ready` in runtime mode, with a preflight warning when there is one; `luuna · <repo> · 3 ready · local` in local mode (or `luuna · project untrusted`, or why lu is unavailable) |
| **Commands** (typed by you, never by the model) | `/luuna [tickets\|memory\|prompts\|runs\|status]` the dashboard · `/luuna-ship <issue-or-ticket>` ship one ticket through the runtime · `/luuna-runs` this project's runs · `/luuna-init` set the repository up and verify it · `/luuna-workflow <ticket-id>` start the guided ticket workflow · `/luuna-sync` commit the stores · `/luuna-prime` check the context · `/luuna-prompt [name]` put a Beacon prompt in the editor · `/luuna-memory [query]` search Atlas · `/luuna-repos` ready work across checkouts · `/luuna-config` audit the setup |
| **Skills** | `luuna` (the work loop and rules), `luuna-runtime` (building through the runtime, with the lessons from building Luuna with Luuna) and `luuna-config` (what each configuration file does and how to change it) |
| **Prompts** | `/luuna-drive <issue-or-ticket>` drive one ticket through the runtime end to end · `/luuna-next [ticket id]` work a ready ticket (local mode) · `/luuna-ticket <description>` file well-formed tickets · `/luuna-expert <area>` create a memory domain seeded from the code · `/luuna-agent <job>` write a reusable agent prompt and store it in `lu prompts` · `/luuna-learn` record this session's lessons · `/luuna-setup` audit the setup and plan the fixes |

What stays human-only: committing the stores (`/luuna-sync`; the agent has no `sync` verb),
deleting, archiving, compacting, pruning and `doctor --fix` (the tool asks you to confirm, and
refuses without a UI), and every decision about intent (the agent may only ask, note, propose,
sprout and add headings, always as its own `agent:<name>`; any other `--as` is refused).

In local mode, what is **not** here, because it lives in the runtime's database: plans, runs
(implement, review, repair), explore, repos/orbit, baselines, publishing, Luuna ticket revisions and
user-scope memory. Runtime mode reaches plans, runs, scouts, baselines and publication through
`lu_runtime`.

## Runtime mode

Runtime mode is how Luuna is built *with* Luuna: the runtime does the work, and the agent drives and
watches it, ticket after ticket, with the owner out of the loop (design:
[docs/runtime-mode.md](docs/runtime-mode.md)).

**The flow.** `/luuna-ship <issue-or-ticket>` (or the `/luuna-drive` prompt) has the agent:

1. check health, the latest baseline and the active-run count;
2. adopt the Missions issue as a runtime ticket (`lu tickets adopt`);
3. scout it (`lu scout --timeout …`): 1-4 read-only scouts propose the plan;
4. approve it: the standing policy first (`lu approve-policy <plan> --json`), otherwise a delegated
   `plan approve` as the configured `approver`, naming the rules the policy did not pass;
5. follow the run through implement, validate, review, repair and publish, then audit it;
6. report the pull request and every `dogfood` ticket it filed, and go on to the next ticket.

**One tool: `lu_runtime`.** `{args: [...]}` runs one allowlisted verb as `lu <args> --json` and
returns a short summary (full JSON in details; capped at 2,000 lines / 50 KB).
`lu scout … --follow` is refused (it would outlive the tool call): start the scout, then check
`["scouting", <id>]`. `scout` and `baseline` get a 10-minute timeout, other verbs 2 minutes.
`{args: ["run","follow",<run>]}` streams the run's phase checklist until it settles and returns the
PR url or the stop reason (Esc stops following, not the run). `{dogfood: {title, output, run?,
labels?}}` files a `bug` ticket labelled `dogfood` with the run id and the exact output. The verb
list, the flow and the lessons are in the `luuna-runtime` skill, so the tool's own prompt stays
short.

**Commands.** `/luuna-ship <issue-or-ticket>` checks health, the baseline and the executing runs, then
sends the agent the runtime workflow. `/luuna-runs` lists this project's runs. `/luuna` → `u` shows
runtime health and runs.

**Watcher, widget and notifications.** While the mode is runtime, the extension polls
`lu run list --json` every `watch.intervalMs` and `lu health --json` every few polls. A widget shows
one line per executing run, then the waiting runs under a heading (`<short id>  <kind>  <ticket>  <state>  <age>  [$cost]`) and the status line
reads like `2 runs · validating, reviewing`. When a run settles you get a notification and a
`luuna-run` result card (state, PR url or stop reason, the audit command), and, with
`watch.wakeAgent`, the agent gets a follow-up so it keeps driving. A fifth run is queued by the
extension instead of being refused by the runtime (about four executing runs is the maximum; waiting runs such as plan_ready do not count). Short ids are the 8 characters after the `<kind>-` prefix, the form lu accepts.

**Autonomy.** With `autonomy: "full"` (the default) nothing in the loop waits on a person: the
policy approves first; only when the policy *refuses* the plan (failing rules) does the agent approve
as the delegated `approver`. If `approve-policy` fails for any other reason (no policy set, the
runtime unreachable), nothing is approved and the tool says what to check. The result and the run's
card say "approved by delegation (agent:<name> for <approver>)". `publish`,
`run cancel` and ticket close/reopen/edit run directly. The agent never passes `--acknowledge-hash`
or `--approved-by`; the extension adds them from the plan and the `approver` setting. With
`autonomy: "supervised"`, plan approve, publish, cancel and ticket edits open a confirmation dialog
(it shows the plan, its hash and budgets for an approval, has no default answer and never says yes
on a timeout), and are refused without a UI.

**What stays human,** one-time or end-of-line, never in the loop: writing the standing approval
policy (`lu set-approval-policy`) and the `approver` setting, once; and merging pull requests
(Luuna never merges). Always forbidden to the agent: `set-approval-policy`, `remove-project`,
`confirm`, `register`, `trust-repo-config`, `repos exec|git-do`, `agent token`, `shutdown`,
`migrate`, `set-store-mode` and a bare `lu`.

**Preflight warnings** go into the agent's context and the status line: a launcher build older than
the checkout's HEAD (fix: `python3 ~/.config/luuna/launch.py build && just lu-restart`, then check
the hash in `lu health`), no passing baseline at the current base, a checkout off the default branch
(plan creation is refused there), uncommitted store files (tickets vanish on a branch switch) and the
active-run count.

**Settings** (in `luuna.json`, see [Settings](#settings)):

| Key | Values | Default | What it does |
|---|---|---|---|
| `mode` | `"auto"`, `"runtime"`, `"local"` | `"auto"` | `auto`: runtime mode when `lu health` is ok, otherwise local mode with the footer warning "runtime down — start it with `just lu-start`". `runtime`: the same fallback and warning, and `lu_runtime` stays registered and answers with that next step. `local`: local verbs only. The `lu health` probe runs with `LUUNA_NO_AUTO_START=1` and a 5 s timeout, so opening a session never starts the runtime. |
| `autonomy` | `"full"`, `"supervised"` | `"full"` | `full`: no dialogs in the loop (policy, then delegated approval). `supervised`: a person confirms plan approve, publish, cancel and ticket edits. |
| `approver` | a name | none | Whose name delegated approvals carry (`--approved-by`). Set once by the owner. Without it, a plan the policy does not pass waits, and the agent says so once. |
| `watch.intervalMs` | 2000-600000 | `15000` | How often the watcher polls runs. |
| `watch.wakeAgent` | `true`, `false` | `true` with `autonomy: "full"` | Send the agent a follow-up when a run settles, so it keeps driving. |

```json
{ "mode": "auto", "autonomy": "full", "approver": "<owner>", "watch": { "intervalMs": 15000 } }
```

## Known limits

- **The bash guard is not a sandbox.** It reads the `lu` calls it can see in a command line. A
  variable (`$LU plan approve …`), a script file, `python`, `node` or `curl` against the runtime's
  API can still reach `lu` or the runtime. Native execution has host permissions.
- **The agent can edit its own settings.** `<agent-dir>/luuna.json` (`autonomy`, `approver`,
  `mode`) is an ordinary file, and the agent's `write` and `edit` tools can change it.
- **Human-only verbs are enforced here only by convention.** The allowlist, the confirm dialogs and
  the forbidden list live in this extension. Real enforcement of `set-approval-policy`, plan
  approval and the other human-only verbs must live in the Luuna runtime.
- **Delegated approvals are not marked in the runtime's audit trail.** `lu plan approve` has no
  reason or note flag, so the runtime records only the `approver` name. The extension marks the
  approval as "approved by delegation (agent:<name> for <approver>)" in the tool result and the run's
  result card.

## Install

You need `lu` from Luuna (any build with `lu intent`, ADR 0080 or later) on your PATH, Pi 1.3.0 or
later (no Pi version is pinned) and Node 22.19.0 or later.

```bash
pi install git:github.com/luuna-ai/pi-luuna-extension
# or, from a checkout:
pi install ./pi-luuna-extension
```

### Try a working copy without changing the installation

`pi -ne -e /path/to/pi-luuna-extension/extensions/luuna/index.ts` loads only the working
copy's **extension entry point**. `-ne` disables automatically discovered extensions, not skills
or prompt templates: if the published package is installed, its skills and prompts can still load.
To select all three resource types from the working copy for one session, run:

```bash
# Set this to the absolute path of your checkout or worktree.
WORKTREE=/path/to/pi-luuna-extension
pi -ne --no-skills --no-prompt-templates \
  -e "$WORKTREE/extensions/luuna/index.ts" \
  --skill "$WORKTREE/skills" \
  --prompt-template "$WORKTREE/prompts"
```

The three disable flags suppress automatic discovery of extensions, skills and prompt templates
(including those in the installed package); the explicit resource paths still load. This avoids
mixing installed and working-copy resources, and also omits other automatically loaded resources
of those types for this session. This checkout supplies the `luuna` and `luuna-config` skills and
prompts such as `/luuna-next` and `/luuna-setup`, not `luuna-runtime` or `/luuna-drive`.

Exit that session and run `pi` normally to return to the installed package. No package settings
are changed, and no reinstall is needed. Do not use `pi install -l` with a working-copy path: it
would record a machine-local path in project settings.

Pi asks whether to trust a project the first time you open it. The extension stays inactive in a
project until you trust it (`/trust` saves the decision).

Finding `lu`:

- `--lu-bin /path/to/lu`, then `LU_BIN=/path/to/lu`, then the first `lu` on PATH. When `--lu-bin`
  or `LU_BIN` is set, it is the only place the extension looks: a stale path makes lu "not found"
  rather than falling back to PATH.
- If `lu` is Luuna's source-install launcher (a short script that runs
  `$HOME/.config/luuna/launch.py`), the extension never runs it. It reads
  `~/.config/luuna/runtime.json` (or `$LUUNA_LAUNCH_CONFIG`) and uses the native client it names,
  `<repository>/<target_dir>/debug/luuna-tui`. If that client is not built, the footer says
  "lu not found" even though `lu` is on PATH (and the lu-backed tests skip): build it, or set
  `LU_BIN` to a native `lu`. For any other launcher, set `LU_BIN` to the native client.

The agent's identity for claims and Intent comes from `--lu-agent`, then `$LUUNA_ROOTS_AGENT`, then
`$ROOTS_AGENT`, then the default `agent:pi`. It must be `agent:<name>`; anything else (such as
`human:…`) makes the `lu_*` tools, `/luuna`, `/luuna-init` and `/luuna-workflow` refuse to act until
you fix it.

If you already have an older hand-made `luuna` extension in `~/.pi/agent/extensions/`, remove it so
the two don't both register tools and commands.

## The /luuna dashboard

`/luuna` opens a dashboard over the editor in interactive Pi. `/luuna tickets`, `/luuna memory` and
`/luuna prompts` (and `/luuna runs` in runtime mode) open it on that screen; `/luuna status` shows the status once, without the
dashboard.

| Screen | What it shows | Keys |
|---|---|---|
| Home | Repository, `lu`, agent identity, ready tickets, intent queue, memory and prompt counts; in runtime mode also the runtime's health, build hash, executing and waiting runs of this project, and the preflight warnings | `t` tickets · `i` intent queue · `m` memory · `p` prompts · `u` runs (runtime mode) · `r` refresh |
| Runs (runtime mode) | This project's runs from `lu run list --json`, newest first, active ones marked | enter opens one · `r` refresh |
| A run | `lu run show <id>` and the latest 20 events of `lu run events <id>` | `r` refresh |
| Ready tickets | Tickets ready to start (`lu tickets ready --respect-schedule`), highest priority first; more than 200 shows "200+" | enter opens one · `r` refresh |
| A ticket | Id, status and title on top, then a preview of `lu tickets show-issue` ending "… N more lines · d shows all" | `c` claim (`lu tickets claim <id> --as <agent>`) · `w` start workflow · `d` full details · `x` close (asks for a reason, then confirms) |
| Intent queue | `lu intent queue`: what waits for a person. Read-only. | |
| Memory | Search Atlas, or the records anchored to a file (`lu memory prime --files`) | `s` search · `f` file |
| Prompts | Beacon prompts (`lu prompts query`), with their status when it is not active | enter puts the resolved prompt in the editor for review (asks before replacing a draft; nothing is sent) · `v` preview |

↑↓ move (or scroll a long text), enter selects, esc goes back and closes on the first screen, `q`
closes from anywhere. The navigation keys follow Pi's configured `tui.select.*` keybindings.

Ready tickets and the intent queue are labelled apart: an empty intent queue reads "no intent
decisions wait for a person", never "no tickets". A count lu could not read shows "unavailable",
never 0. Problems in the settings files show as "Settings" lines on the home screen and in the
status. Text from the stores is shown with escape and control sequences removed.

The dashboard runs only local verbs and, in runtime mode, the read-only runtime verbs `health`,
`run list`, `run show` and `run events`; it never starts, approves, cancels or publishes a run. It
claims only as the agent identity, never writes intent, and
confirms before closing a ticket. "Start workflow" sends `/luuna-workflow <id>` and closes the
dashboard (the command handles a busy agent itself); when `workflow.enabled` is false it says so
instead.

In RPC mode the same screens are select dialogs, each of which gives up after two minutes, so a
client that never answers cannot hold the command open. Choosing a prompt offers "Insert into the
editor", "Preview" and "Back", and text is sent as notifications of at most 60 lines or 8 KB. In
print and JSON modes `/luuna` writes the status (or why it cannot run) to stderr and returns.

## Setting a repository up: /luuna-init

Creating the `.luuna/` stores is not a working setup on its own: agents find Luuna through their
instruction files and, optionally, session hooks. `/luuna-init` does all of it, only for what is
missing, so running it again is safe.

1. Asks which optional hooks to install, when they are not already: Claude Code hooks (default
   **on**) and the Codex hook (default **off**). Then shows the plan and asks you to confirm.
2. Stores: a store counts as present only when its `config.yaml` exists. `lu <group> init` runs for
   each missing store (`tickets`, `memory`, `prompts`, `intent`) and finishes a half-created
   tickets, memory or intent store. A present store keeps its data; only its missing union-merge
   lines in `.gitattributes` are restored. A half-created `.luuna/beacon/` is left to you, because
   `lu prompts init` refuses an existing folder: the plan lists it under "Needs you (not done
   here)" as `mv .luuna/beacon .luuna/beacon.partial && lu prompts init`, then compare, delete the
   `.partial` folder and run `/luuna-init` again.
3. Agent onboarding, always: when neither `AGENTS.md` nor `CLAUDE.md` exists, creates `AGENTS.md`
   and a `CLAUDE.md` that contains `@AGENTS.md`; when only `AGENTS.md` exists, adds that `CLAUDE.md`.
   It never overwrites a file. Then `lu tickets onboard`, `lu memory onboard`, `lu prompts onboard`.
4. Hooks, when chosen: `lu tickets setup claude`, `lu memory setup claude` and
   `lu intent setup claude --project` (write only `.claude/settings.json` in the repository);
   `lu memory setup codex` (writes only `.codex/config.toml` in the repository).
5. Verifies: the store doctors (`lu tickets doctor`, `lu memory doctor`, `lu prompts doctor`) pass,
   `lu prime` and `lu intent prime --hook` print something, `lu memory setup --check claude` (or
   `--check codex`) passes for the hooks you chose, and the `lu_config` audit has no problems. The
   audit checks all eight union-merge lines lu writes (tickets 3, memory 1, prompts 3, intent 1), so
   a repository set up by an older lu may now see warnings for the templates, plans, schemas or
   artifacts lines.

The report keeps what was done, what was already in place, what failed (with lu's output, and a
`fix: <command>` line when there is one) and what is still yours to do apart. It never calls the
setup finished because the stores exist. Under "Still to do by you":

- The half-created `.luuna/beacon/` step, if any, comes first.
- Committing: whenever `git status` shows uncommitted setup files, even on a rerun that changed
  nothing, the report gives `git add -- <paths> && git commit -m "Set up Luuna" -- <paths>`.
  `/luuna-sync` commits only the four `.luuna/` stores; `AGENTS.md`, `CLAUDE.md`, `.gitattributes`,
  `.claude/settings.json` and `.codex/config.toml` need that `git add`.
- Starting a new Claude Code or Codex session, so new hooks load.
- Optional: registering Pi for this project. The package is usually installed once for your user.
  To pin it to the project, run `pi install -l git:github.com/luuna-ai/pi-luuna-extension` and trust
  the project. Never `pi install -l` a local path: it records a path that exists only on your
  machine.

Without a UI (print and JSON modes), `/luuna-init` changes nothing and prints the same steps as
commands to run by hand.

## Working a ticket: /luuna-workflow

`/luuna-workflow <ticket-id>` (or "Start workflow" on a ticket in `/luuna`) gives the agent one set of
instructions for the whole ticket: inspect it, claim it, read the project memory, plan (and break it
down with `lu_tickets breakdown` when it is too large), implement, run the quality gates, verify each
acceptance criterion with evidence, close it only when every criterion is verified, record lessons,
and report what a person still has to check.

Before it sends anything it checks the ticket with `lu tickets show-issue <id> --json`. It refuses an
unknown id, a closed ticket, a ticket assigned to anyone other than this agent (whatever its status),
and one waiting on an open blocker. It also refuses to send when no model is selected (`--model`,
or `/model` in interactive Pi). Without a UI its messages go to stderr as `luuna: …`.

The command itself only reads; the agent does the work through the `lu_*` tools, so the guards and
confirmations still apply. The instructions say the workflow does not authorise syncing,
committing, pushing, destructive actions or acting for a person in Intent, even when a configured
check, the ticket or a file in the repository says otherwise.

### Settings

Settings are read from JSON files each time a command needs them, later files overriding earlier
ones key by key:

| Order | File | Scope |
|---|---|---|
| 1 | built-in defaults | |
| 2 | `<agent-dir>/luuna.json` | all projects. `<agent-dir>` is Pi's agent directory: `~/.pi/agent` unless `PI_CODING_AGENT_DIR` or `pi --agent-dir` moves it. |
| 3 | `.pi/luuna.json` in the folder Pi was started in | this project, read only when Pi trusts the project. The file does not make Pi ask about trust: Pi trusts a folder by default unless it has resources that need trust (such as `.pi/settings.json`, extensions, skills or prompts), so this file usually carries the same trust as the repository's `AGENTS.md`. |

| Key | Values | Default | What it does |
|---|---|---|---|
| `workflow.enabled` | `true`, `false` | `true` | `false` makes `/luuna-workflow` (and "Start workflow" in `/luuna`) refuse and say how to turn it back on. `/luuna`, the other commands and the `lu_*` tools are unaffected. |
| `workflow.deliver` | `"send"`, `"insert"` | `"send"` | `"send"` gives the instructions to the agent at once (as a follow-up when it is busy). `"insert"` puts them in the editor for review in interactive Pi: it refuses while the agent is busy, and asks before replacing a draft (the command's only dialog). RPC, print and JSON modes always send and never open a dialog. A project file cannot turn a global `"insert"` back into `"send"` (it gets a warning instead). |
| `workflow.checks` | list of commands | `[]` | Quality-gate commands the workflow tells the agent to run and pass. Empty means the checks the repository documents. A project file's list replaces the global one. |

```json
{ "workflow": { "enabled": true, "deliver": "insert", "checks": ["npm test"] } }
```

A file that is not valid JSON, or not an object, is skipped as a whole; a key with a wrong value or
an unknown key is skipped by itself. Each problem is shown as a warning naming the file and what to
change, and the setting falls back to the less specific file, then to the default. An untrusted
project's `.pi/luuna.json` is ignored with a warning.

## Committing and other checkouts

- `/luuna-sync` makes one git commit of only the changed files under `.luuna/missions`,
  `.luuna/atlas`, `.luuna/beacon` and `.luuna/roots`, after you confirm. New files are included;
  your other staged files stay staged. It runs only in the main checkout and refuses in a linked
  worktree (Luuna can route a worktree's tickets and memory to the main checkout's stores).
- `/luuna-repos` lists, read-only, the current checkout and each path in `LUUNA_PI_REPOS` (separated
  by `:`, or `;` on Windows): its stores and up to three ready tickets. To work in another
  repository, start Pi there.
- `/luuna-prime` reports whether there is Luuna context and how long it is, and redraws the footer.
  The context itself reloads before every turn.

These commands, `/luuna-prompt` and `/luuna-memory` need Pi's interactive or RPC mode; without a UI
they do nothing.

## Driving it from another app

The extension works the same in Pi's RPC and print modes, so a host application (such as a Luuna
workbench side panel) can run Pi headless with this package and send it prompts:

```bash
pi --mode rpc -e /path/to/pi-luuna-extension
```

Without a UI, verbs that need a person's confirmation (delete, archive, compact, prune,
`doctor --fix`) are refused with a message rather than run; in RPC mode the host receives the
confirmation as an extension UI request and answers it. `/luuna` and `/luuna-init` ask through
select and confirm dialogs in RPC and never wait on a dialog the mode cannot show.
`/luuna-workflow <id>` always sends in RPC, print and JSON modes; in print mode
(`pi -p "/luuna-workflow <id>"`) it waits for the run it started. The prompts above are the
ready-made actions such a host can offer as buttons (`/luuna-ticket …`, `/luuna-expert …`,
`/luuna-setup`).

## How local mode keeps the runtime out

These rules hold in local mode, and for the `lu_*` store tools in both modes. Runtime mode reaches
the runtime only through `lu_runtime`, its allowlist and its gates.

- Nothing runs `lu` in a project Pi does not trust, not even the version handshake.
- Every `lu` call is an argv array (no shell), run at the git root. Its environment drops
  `LUUNA_URL`, `LUUNA_API_TOKEN`, `LUUNA_GITHUB_TOKEN`, `LUUNA_PI_AUTH_FILE` and the `GIT_*` path
  variables a git hook may export, and sets `LUUNA_NO_AUTO_START=1` and `GH_TELEMETRY=false`.
- Every call first asks `lu --component-verb` whether its verb is local, and runs only if it is.
  The tests check every verb the tools offer the same way, so a runtime verb can never be listed by
  mistake.
- Bash calls to `lu` are checked with the same probe before they run. The bash guard reads each
  command like a shell and also catches `lu` behind `bash -c`, `eval`, `xargs`, `find -exec`,
  `timeout`/`nice`-style prefixes, `$(command -v lu)` and substitution output run as code
  (`bash -c "$(cat <<'EOF' … EOF)"`). It is a guard against mistakes, not a sandbox. It cannot see
  `lu` reached through a variable holding the name or the whole command (`$LU plan list`), a name
  built at run time, a script file (`bash run.sh`, `source x.sh`, `make`, `npm run`), an alias or
  a function defined earlier, another interpreter (`python -c`, `node -e`), an `env -S` string,
  text piped into a shell from anything but `echo`, `printf` or `cat`, or runners such as
  `parallel`, `tmux`, `ssh` and `npx`. A command too large or too deeply nested to read is blocked
  whenever any word names `lu`.
- Source-install launchers are resolved to their native client without being run.
- The end-to-end tests run a real Pi session and check that nothing was written to `$HOME`.

## Development

```bash
npm install
npm run check          # typecheck + tests (scripts/check.sh)
git config core.hooksPath .githooks   # run the checks before every push
```

There is no hosted CI. The tests use the real `lu` when it is on PATH (or `$LU_BIN`) and skip the
lu-backed tests otherwise. To test against one Luuna checkout, set
`LU_BIN=/path/to/luuna/target/debug/luuna-tui`. `test/sdk.test.ts` drives a real Pi session with
Pi's scripted (faux) model, so it needs no API key.

Tests that replace `HOME` with an empty folder, to prove nothing is written there, set `LU_BIN` to
the `lu` resolved with the real `HOME` (`LU` in `test/helpers.ts`) **before** replacing it: `lu` may
be the source-install launcher, which reads `$HOME/.config/luuna`. `GH_TELEMETRY=false` is set for
every `lu` call because `gh`, which `lu prime` can run to find the current pull request, otherwise
writes `$HOME/.local/state/gh/device-id`.

| File | Role |
|---|---|
| `extensions/luuna/index.ts` | The extension: trust gate, handshake, agent identity, context, guards, footer |
| `src/host.ts` | The contract between the extension and the modules that register commands |
| `src/tools.ts` | The four tools and `lu_config` |
| `src/verbs.ts` | Which verbs the model may call, which write, which need confirmation |
| `src/lu.ts` | Finding and running `lu`, the scrubbed environment, the local-verb probe, the version check, the per-repo write queue |
| `src/workspace.ts` | The checkout and its stores, linked worktrees, the store-only commit behind `/luuna-sync` |
| `src/commands.ts` | `/luuna-sync`, `/luuna-prime`, `/luuna-prompt`, `/luuna-memory`, `/luuna-repos`, `/luuna-config` |
| `src/dashboard.ts` | `/luuna`: runs lu and drives the overlay, the RPC dialogs and the status |
| `src/dashboard-model.ts` | The dashboard's screens, keys and rendering, as pure functions |
| `src/runtime-client.ts` | Finding and running `lu` for the runtime, the runtime verb allowlist and rules, health and follow |
| `src/runtime-tools.ts` | `lu_runtime` (verbs, run follow, dogfood), the approval and publish gates |
| `src/runtime-watch.ts` | The background run watcher, widget, notifications and result cards |
| `src/runtime-workflow.ts` | `/luuna-ship`, `/luuna-runs` and the runtime workflow instructions |
| `src/mode.ts` | Choosing the mode, which verbs each mode allows, preflight warnings |
| `src/init.ts` | `/luuna-init`: inspect, plan, apply, verify, report |
| `src/workflow.ts` | `/luuna-workflow` and the workflow instructions |
| `src/settings.ts` | Reading `luuna.json` (keys, defaults, precedence, diagnostics) |
| `src/guards.ts` | Translating Pi tool calls into lu's guard hooks |
| `src/bash.ts` | Finding `lu` calls in a bash command |
| `src/context.ts` | Building the `<luuna>` context section |
| `src/config.ts` | Auditing the repository's Luuna configuration (lu_config, /luuna-config, /luuna-init) |
| `skills/luuna/SKILL.md` | What the agent reads when working with Luuna |
| `skills/luuna-runtime/SKILL.md` | What the agent reads when building through the runtime, with the lessons |
| `skills/luuna-config/SKILL.md` | What the agent reads when explaining or checking the setup |
