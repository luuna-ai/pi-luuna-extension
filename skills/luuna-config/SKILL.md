---
name: luuna-config
description: Explain and check how a repository is set up for Luuna - AGENTS.md and CLAUDE.md, the .luuna stores and their config.yaml, merge rules, the workbench's tui.json and Pi. Use when the user asks how to configure Luuna, why an agent is missing context, or what to set up next.
---

# Configuring Luuna for a repository

Start with `lu_config` action `audit`. It lists every file below, says which exist, and gives
findings with the `lu` command that fixes each. Explain the findings in plain words, recommend an
order, and let the person run the fixes (or run the local `lu_*` verb yourself when they ask).
Use `lu_config` action `read` to quote a file. Never edit `.luuna/` files by hand.

## What each piece is for

| File | What it does | How to change it |
|---|---|---|
| `AGENTS.md` | The instructions Pi, Codex and most agents read. Holds one Luuna section between `<!-- luuna:start -->` and `<!-- luuna:end -->` telling agents to run `lu prime`. | Edit the prose freely. `lu tickets onboard` writes or refreshes the Luuna section; never hand-edit inside the markers. |
| `CLAUDE.md` | What Claude Code reads. Best as the single line `@AGENTS.md`, so every agent reads one file. | When it is a pointer, onboarding puts the Luuna section in `AGENTS.md` only. |
| `.luuna/missions/config.yaml` | Tickets (`lu tickets`): id prefix, statuses. | `lu tickets config` |
| `.luuna/atlas/config.yaml` | Project expertise (`lu memory`): domains, prime budget, session-close reminder. | `lu memory config`, `lu memory add-domain` |
| `.luuna/beacon/config.yaml` | Versioned prompts (`lu prompts`): where prompts are emitted. | `lu prompts config` |
| `.luuna/roots/config.yaml` | The owner's intent (`lu intent`). Only the person writes human intent. | `lu intent` (a person) |
| `.gitattributes` | `merge=union` lines so parallel branches never lose store records. | Written by each `lu <group> init`. |
| `.luuna/tui.json` | Project overrides for the `lu` workbench: keys, theme, layout. Overrides the user's own `~/.config/luuna/tui.json`. | Edit as JSON; `luuna-tui --print-config` prints every default. |
| `.pi/` | Pi's project settings, extensions and prompts. Loaded only after the person trusts the project. | `pi config --local` |

## Hooks for other agents

`lu tickets setup claude` and `lu memory setup claude` install one Claude Code session-start hook
that runs `lu prime`, plus the store guards. `lu memory setup codex` does the same for Codex. Pi
needs none of that: this extension primes the session and guards the stores itself.

## What needs the Luuna runtime

Plans, runs, explore, repositories, baselines and publishing live in the runtime (`lu` without a
local verb, or the desktop app). Point the person there; this Pi setup cannot reach them.
