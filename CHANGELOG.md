# Changelog

## [0.3.0] - 2026-12-05

- `/luuna` is an interactive dashboard in interactive Pi: ready tickets (details, claim, start a
  workflow, close with confirmation), the intent queue (read-only, labelled apart from tickets),
  Atlas search and records for a file, and Beacon prompts inserted into the editor for review.
  `/luuna [tickets|memory|prompts|status]` opens on a screen; RPC uses timed dialogs.
- `/luuna-workflow <ticket-id>`: a guided ticket workflow (inspect, claim, memory, plan or break
  down, implement, quality gates, verify each acceptance criterion, close, report). On by default
  and sent at once; configure `workflow.enabled`, `workflow.deliver` (`send` or `insert`) and
  `workflow.checks` in `<agent-dir>/luuna.json`, then `.pi/luuna.json` in a trusted project. It
  only reads, and its instructions do not authorise sync, commit, push or destructive actions.
- `/luuna-init` sets up a working integration instead of only creating stores: missing stores only,
  agent onboarding (AGENTS.md plus a `@AGENTS.md` CLAUDE.md), Claude Code hooks (offered, on by
  default) and the Codex hook (offered, off by default), then verification (store doctors, a
  non-empty `lu prime`, the hook checks, the configuration audit). The report keeps done, failed
  and still-to-do apart. The `lu_config` audit gained findings for these hooks and for Pi
  registered by a local path.
- Project trust: nothing runs `lu` until Pi trusts the project. An untrusted project gets no
  context, store guards or memory on read, and the `lu_*` tools and commands refuse; `lu_config`
  and `/luuna-config` still work.
- The Luuna context reloads before every user turn (`lu prime --budget 1800` plus
  `lu intent prime --hook`, capped at 16,000 characters with room kept for intent).
- The agent has no `sync` verb, cannot pass an `--as` other than its own `agent:<name>` identity,
  and cannot run `lu` write verbs in bash (it uses the `lu_*` tools); `doctor --fix` asks first.
- The bash guard reads commands like a shell: it catches `lu` behind `bash -c`, `eval`, `xargs`,
  `find -exec`, `timeout`/`nice`-style prefixes and `$(command -v lu)`, and no longer splits on a
  `;` inside quotes. It still cannot see `lu` reached through a variable, a script or an alias.
- Finding `lu`: `--lu-bin` or `LU_BIN`, when set, is the only candidate. The source-install
  launcher is resolved to its native client without being run. Every call runs with
  `LUUNA_NO_AUTO_START=1` and `GH_TELEMETRY=false` and without `GIT_*` path variables.
- New `/luuna-prompt [name]`, `/luuna-memory [query]` and `/luuna-repos` (`LUUNA_PI_REPOS`).
  `/luuna-sync` makes one commit of only the four `.luuna/` store folders from the main checkout
  and refuses in a linked worktree; `/luuna-prime` only reports.
- Fixed: tests failed when `lu` is the `$HOME` launcher and HOME is replaced, and `gh` (run by
  `lu prime`) wrote `$HOME/.local/state/gh/device-id`. Tests set `LU_BIN` before replacing HOME.

## [0.2.0] - 2026-12-05

- `lu_config` tool and `/luuna-config` command: a read-only audit of AGENTS.md, CLAUDE.md, the
  stores' config.yaml, union-merge lines, .luuna/tui.json and .pi, each finding with its fix.
- `luuna-config` skill explaining every configuration file and how to change it.
- Prompts `/luuna-ticket`, `/luuna-expert`, `/luuna-agent`, `/luuna-learn` and `/luuna-setup`.
- README: running the package headless (`pi --mode rpc`) from another app.

## [0.1.0] - 2026-12-05

- First version: lu_tickets, lu_memory, lu_prompts and lu_intent tools over lu's local verbs;
  `lu prime` and Intent context as one system-prompt section; lu's store guards on write, edit and
  bash; runtime verbs refused in bash; memory attached on read; footer status; /luuna,
  /luuna-init, /luuna-sync, /luuna-prime; the luuna skill and /luuna-next prompt.
