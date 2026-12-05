# Luuna for Pi

Open Pi in a repository to work with its Luuna tickets, file-anchored expertise, versioned prompts and project intent. One installation works across checkouts. The package uses the local verbs of the installed Luuna CLI and runs without a Luuna server or desktop application.

## Install

Use Pi 1.3.0 or later, Node 22.19 or later and a Luuna build with the unified command map and Intent (ADR 0080 or later). To use changes in a local checkout immediately, give Pi its absolute path.

```sh
pi install /absolute/path/to/pi-luuna-extension
```

Pi stores this package selection in your user settings and discovers its extension, skill and prompt when you next start Pi. Use `pi install -l /absolute/path/to/pi-luuna-extension` for a project-only installation. The published Git source is `git:github.com/luuna-ai/pi-luuna-extension`.

If an older hand-written Luuna extension is active, disable it first to avoid duplicate commands. For the installation at `~/.pi/agent/extensions/luuna/index.ts`, a reversible migration is:

```sh
mv -n ~/.pi/agent/extensions/luuna/index.ts ~/.pi/agent/extensions/luuna/index.ts.disabled
pi install /absolute/path/to/pi-luuna-extension
```

Pi finds the executable through `--lu-bin`, `LU_BIN`, then `PATH`. The macOS source-install shell shim that calls `~/.config/luuna/launch.py` is resolved to its configured native `luuna-tui` executable before the first probe. If you use another launcher, set `LU_BIN` to the native client that implements `--component-verb`. Override the default identity, `agent:pi`, with `--lu-agent agent:<name>`.

## Working in one repo

Start Pi in the checkout or any subdirectory and run `/luuna`. In a fresh repository, `/luuna-init` shows the missing stores and initializes them after confirmation. A second run skips everything already initialized.

| Command | What happens |
|---|---|
| `/luuna` | Shows the checkout, executable, agent identity, initialized stores, ready tickets and intent queue. |
| `/luuna-ticket` | Choose a ready ticket. Luuna claims it under your session identity and Pi puts a starting prompt into the editor. Review it and send when ready. |
| `/luuna-next [ticket ID or criteria]` | Ask the agent to select eligible work, claim it, check memory, implement, test and close the ticket. Blocked work stays open. |
| `/luuna-memory [query]` | Search this checkout’s Atlas records. |
| `/luuna-prompt [name[@version]]` | Choose an active Beacon prompt or resolve one by name. Pi inserts the resolved body into the editor for review. |
| `/luuna-prime` | Reload the current context and footer. Pi also reads the stores before each user turn so changes made by other sessions reach the next prompt. |
| `/luuna-sync` | Confirm one Git commit covering changed files in the four store directories, including Intent. Unrelated staged files stay staged. Review any `.gitattributes` edits from initialization separately. |

## Several repos and worktrees

Set `LUUNA_PI_REPOS` to the additional **trusted local checkouts** you want in `/luuna-repos`. Use absolute paths separated by a colon on macOS/Linux or a semicolon on Windows. For example, with these two checkouts on macOS:

```sh
export LUUNA_PI_REPOS="$HOME/github/luuna/luuna:$HOME/github/luuna/pi-luuna-extension"
```

`/luuna-repos` includes the current checkout, lists each configured repository once and shows up to three schedule-eligible tickets per repo. It is a read-only view. To claim or edit work in another repo, start Pi there. Opening a nested independent Git repository with no store leaves that group inactive even when its parent uses Luuna.

Linked Git worktrees follow Luuna’s native store routing. With initialized Missions stores in both checkouts, a ticket claim in a worktree can update the main checkout’s tickets. Atlas can also use the main checkout. Perform store sync from the main checkout. Inspect worktree-local changes separately with `git status` there.

## What the agent receives

| Tool | Store | Typical work |
|---|---|---|
| `lu_tickets` | `.luuna/missions` | Inspect ready or blocked work, claim issues, update dependencies, close tickets |
| `lu_memory` | `.luuna/atlas` | Search project expertise, find file-anchored records, record outcomes |
| `lu_prompts` | `.luuna/beacon` | Query, resolve and maintain versioned prompts |
| `lu_intent` | `.luuna/roots` | Read project intent, ask, note, propose, sprout and contribute headings |

Each tool takes a `verb`, optional CLI `args`, and optional `stdin`. For example, call `lu_tickets` with `{"verb":"ready","args":["--respect-schedule"]}`. Use `args: ["--help"]` for a verb’s flags. The extension asks the installed CLI whether a verb is local before dispatch. Plans, managed runs, baseline execution, exploration, publishing and remote orchestration belong to the Luuna runtime.

In a trusted project, the extension gathers `lu prime` and `lu intent prime --hook` into a single budgeted Pi context section and reserves room for the owner’s intent. Successful reads can attach Atlas records for the file, including when Pi starts below the Git root. The footer shows the current repository and its ready count.

Luuna’s store hooks screen Pi file edits and recognized shell calls. The Bash check recognizes common direct invocations and wrappers. It is a guard against mistakes and does not sandbox arbitrary shell code, other extensions, or user-entered commands. The extension runs in Pi’s process and trusted Luuna repository configuration can invoke hooks. Destructive structured tools ask for confirmation and fail in headless mode. Store commits go through the human slash command.

## Development

```sh
npm run check
# To check against a particular Luuna checkout:
LU_BIN=/absolute/path/to/luuna/target/debug/luuna-tui npm run check
```

The checks typecheck the extension and run a real Pi SDK session with a scripted model. Native integration tests exercise independent repositories, nested checkouts, linked worktrees, ticket claiming, prompt insertion, context refresh and scoped Git commits. They skip when Luuna is unavailable. The Git hook can run the same checks before each push with `git config core.hooksPath .githooks`.
