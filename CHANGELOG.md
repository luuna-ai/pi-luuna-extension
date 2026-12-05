# Changelog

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
