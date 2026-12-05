# Changelog

## [0.2.0] - 2026-12-05

- Add an interactive ticket picker, Beacon prompt insertion, Atlas search and a read-only overview of configured repositories.
- Refresh project context before each user turn, reserve space for Intent and resolve file-anchored memory from Pi's working directory.
- Check local dispatch against the installed binary, honor Pi project trust and keep uninitialized nested repositories out of their parent's stores.
- Sync all four store directories in a path-limited Git commit from the main checkout.
- Resolve the macOS source-install launcher to the native Luuna client.

## [0.1.0] - 2026-12-05

- First version: lu_tickets, lu_memory, lu_prompts and lu_intent tools over lu's local verbs;
  `lu prime` and Intent context as one system-prompt section; lu's store guards on write, edit and
  bash; runtime verbs refused in bash; memory attached on read; footer status; /luuna,
  /luuna-init, /luuna-sync, /luuna-prime; the luuna skill and /luuna-next prompt.
