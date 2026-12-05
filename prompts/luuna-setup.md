---
description: Check how this repository is set up for Luuna and what to do next
---
Use the luuna-config skill. Run lu_config audit and explain each finding in plain words, grouped by the four parts of a setup: stores, agent onboarding (AGENTS.md, CLAUDE.md), agent hooks (Claude Code, Codex) and Pi. Then give me the fixes in the order you recommend, with the exact command for each.

If the repository is not set up, or only partly, recommend /luuna-init: it creates only the missing stores, onboards the agents, offers the Claude Code hooks (on by default) and the Codex hook (off by default), and verifies the result. If it is unclear which agents I use, ask me before recommending hooks. Never call the setup working because the .luuna/ stores exist: say what was verified (store doctors, non-empty lu prime, the hook check, an audit with no fix items) and list what is still pending for me, such as committing or the optional Pi registration.

Do not run anything that writes until I say so.
