---
name: luuna-config
description: Explain, check and set up how a repository uses Luuna - the .luuna stores, AGENTS.md and CLAUDE.md, Claude Code and Codex hooks, merge rules, the workbench's tui.json and Pi. Use when the user asks to initialize or configure Luuna, why an agent is missing context, or what to set up next.
---

# Configuring Luuna for a repository

Start with `lu_config` action `audit`. It lists every file below, says which exist, and gives
findings with the command that fixes each (`fix` items are problems, `note` items are optional).
Explain the findings in plain words, recommend an order, and let the person run the fixes (or run
the local `lu_*` verb yourself when they ask). Use `lu_config` action `read` to quote a file. Never
edit `.luuna/` files by hand.

## What a working setup is

Creating the `.luuna/` stores is not a working setup on its own: agents only pick Luuna up through
their instruction files and, optionally, session hooks. A setup has four parts:

| Part | What it gives | How | Default |
|---|---|---|---|
| Stores | Tickets, memory, prompts and intent records in `.luuna/`, with union-merge rules in `.gitattributes`. A store exists when its `config.yaml` does. | `lu tickets init`, `lu memory init`, `lu prompts init`, `lu intent init`, only for a missing store: on an existing one `lu prompts init` exits 1 and `lu intent init` exits 5. A folder without `config.yaml` is half-created: tickets, memory and intent init finish it, but `lu prompts init` refuses any existing `.luuna/beacon/`, so move it aside first (`mv .luuna/beacon .luuna/beacon.partial && lu prompts init`) and compare. | Always |
| Agent onboarding | Every agent is told to run `lu prime`: a Luuna section in `AGENTS.md`, and a `CLAUDE.md` that is the single line `@AGENTS.md`. | Create `AGENTS.md` (and the pointer) first when neither file exists, because `lu tickets onboard` alone writes only `CLAUDE.md`, which Codex and Pi do not read. Then `lu tickets onboard`, `lu memory onboard`, `lu prompts onboard`. Never overwrite existing text. | Always |
| Claude Code hooks | `lu prime` and `lu intent prime --hook` at session start, and guards that refuse hand edits to the stores. Writes only `.claude/settings.json` in the repository. | `lu tickets setup claude`, `lu memory setup claude`, `lu intent setup claude --project`; check with `lu memory setup --check claude`. | Offered, on |
| Codex hook | `lu prime` when a Codex session starts. Writes only `.codex/config.toml` in the repository. | `lu memory setup codex`; check with `lu memory setup --check codex`. | Offered, off |

Pi needs none of the hooks: this extension primes the session and guards the stores itself. It is
usually installed once for the user (`pi install git:github.com/luuna-ai/pi-luuna-extension`). Do not
register it per project for the person: `pi install -l <local path>` records a path that exists only
on that machine, and Pi ignores `.pi/settings.json` until the project is trusted. If they want it
pinned to the project, the portable form is `pi install -l git:github.com/luuna-ai/pi-luuna-extension`.

When the person asks to "initialize" or "set up" Luuna, point them to `/luuna-init`, which does all
of the above: it creates only what is missing, asks about the hooks, and verifies. If it is unclear
which agents they use, ask before installing hooks. `/luuna-init` needs Pi's interactive or RPC
mode; without a UI it prints the same steps as commands instead.

## Verify before calling it done

Never report a setup as working because the stores exist. Check, and report what passed:

- `lu tickets doctor`, `lu memory doctor`, `lu prompts doctor` pass;
- `lu prime` prints context (non-empty), and `lu intent prime --hook` prints the owner's intent;
- `lu memory setup --check claude` passes when Claude Code hooks were chosen (`--check codex` for Codex);
- `lu_config audit` has no `fix` items.

Report what was done, what failed (with lu's output) and what only the person can do, separately:
commit the setup whenever `git status` shows uncommitted setup paths, even if this run changed
nothing (`/luuna-sync` commits only the `.luuna/` stores; `AGENTS.md`, `CLAUDE.md`, `.gitattributes`,
`.claude/settings.json` and `.codex/config.toml` need `git add`; a path-limited
`git commit -m "Set up Luuna" -- <paths>` leaves other staged files alone; never commit
`.claude/settings.local.json`), start a new Claude Code or Codex session to load new hooks, and the
optional Pi registration.

## What each file is for

| File | What it does | How to change it |
|---|---|---|
| `AGENTS.md` | The instructions Pi, Codex and most agents read. Holds one Luuna section between `<!-- luuna:start -->` and `<!-- luuna:end -->` telling agents to run `lu prime`. | Edit the prose freely. `lu tickets onboard` writes or refreshes the Luuna section; never hand-edit inside the markers. |
| `CLAUDE.md` | What Claude Code reads. Best as the single line `@AGENTS.md`, so every agent reads one file. | When it is a pointer, onboarding puts the Luuna section in `AGENTS.md` only. |
| `.luuna/missions/config.yaml` | Tickets (`lu tickets`): id prefix, statuses. | `lu tickets config` |
| `.luuna/atlas/config.yaml` | Project expertise (`lu memory`): domains, prime budget, session-close reminder. | `lu memory config`, `lu memory add-domain` |
| `.luuna/beacon/config.yaml` | Versioned prompts (`lu prompts`): where prompts are emitted. | `lu prompts config` |
| `.luuna/roots/config.yaml` | The owner's intent (`lu intent`). Only the person writes human intent. | `lu intent` (a person) |
| `.gitattributes` | `merge=union` lines so parallel branches never lose store records: three for tickets (`issues`, `templates`, `plans`), one for memory, three for prompts (`prompts`, `schemas`, `artifacts`) and one for intent. | Written by each `lu <group> init`. On an existing store, re-run `lu tickets init` or `lu memory init` (they add only the missing lines); for prompts and intent, append the lines the audit names. |
| `.claude/settings.json` | Claude Code project settings, including the Luuna hooks. | The `lu … setup claude` commands above; `--remove` takes Luuna's hooks out. |
| `.codex/config.toml` | Codex project settings, including the Luuna hook. | `lu memory setup codex`; `lu memory setup --remove codex`. |
| `.luuna/tui.json` | Project overrides for the `lu` workbench: keys, theme, layout. Overrides the user's own `~/.config/luuna/tui.json`. | Edit as JSON; `luuna-tui --print-config` prints every default. |
| `.pi/` | Pi's project settings, extensions and prompts. Loaded only after the person trusts the project. | `pi config --local` |

## What needs the Luuna runtime

Plans, runs, scouts, baselines and publishing live in the runtime. The extension has two modes,
chosen by `mode` in `<agent-dir>/luuna.json` or a trusted project's `.pi/luuna.json`:

- `auto` (default): runtime mode when `lu health` answers ok, local mode otherwise.
- `runtime`: runtime mode, falling back to local (with a warning) when the runtime is unavailable.
- `local`: local verbs only, as before v0.4.0; the runtime is never used.

In runtime mode the agent drives the runtime through one tool, `lu_runtime` (the `luuna-runtime`
skill), and a background watcher polls runs every `watch.intervalMs` (default 15000, 2000-600000).
`autonomy` is `full` by default: the policy approves first, otherwise the agent approves as the
`approver` named in settings, and nothing waits on a dialog; `watch.wakeAgent` (on with full
autonomy) wakes the agent when a run settles. `supervised` puts a confirmation dialog in front of
plan approve, publish, cancel and ticket edits. The person's part is one-time and end-of-line:
writing the approval policy (`lu set-approval-policy … --as <name>`) and `approver` once, and
merging pull requests. A stale runtime build is fixed with
`python3 ~/.config/luuna/launch.py build && just lu-restart`; check `lu health` for the new hash.
