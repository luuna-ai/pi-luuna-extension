---
name: luuna
description: Work in a repository that uses Luuna (.luuna/ folder) - tickets, project memory, prompts and intent through the lu_* tools. Use when picking up work, closing it, recording lessons, or when the user mentions lu, Luuna, tickets, memory or intent.
---

# Working with Luuna in Pi

This repository keeps its tickets, project memory, prompts and the owner's intent in `.luuna/`,
managed by the `lu` CLI. In Pi you reach `lu` through four tools. Each takes a `verb` and the
verb's own command-line `args`, and returns lu's JSON.

| Tool | Store | Common verbs |
|---|---|---|
| `lu_tickets` | `.luuna/missions/` | `ready`, `show-issue`, `claim`, `update`, `close`, `new-issue`, `dep`, `search` |
| `lu_memory` | `.luuna/atlas/` | `search`, `prime` (`--files <path>`), `show`, `record`, `outcome`, `learn` |
| `lu_prompts` | `.luuna/beacon/` | `query`, `show`, `resolve`, `create`, `update`, `emit` |
| `lu_intent` | `.luuna/roots/` | `list`, `view`, `context`, `queue`, `ask`, `note`, `propose`, `sprout` |

Use `args: ["--help"]` with any verb to see its flags.

## The work loop

1. `lu_tickets ready --respect-schedule` and pick one. `lu_tickets show-issue <id>` for the detail.
2. `lu_tickets claim <id>` (the extension signs it as the agent). Start implementing only after the claim succeeds.
3. Before editing unfamiliar code: `lu_memory prime --files <path>` or `lu_memory search "<topic>"`.
   Reading a file already attaches the memory records anchored to it.
4. Do the work. Run the project's tests.
5. Close completed work with `lu_tickets close <id>`. If blocked, record the blocker and leave the ticket open. Split follow-ups into new issues with `new-issue`, linked with `dep add`.
6. Record only what a future agent would get wrong: `lu_memory learn` to see changed files, then
   `lu_memory record <domain> --type failure|convention|decision|pattern --description "…"`.
7. Tell the user to run `/luuna-sync` to commit `.luuna/` changes (you cannot commit them yourself).

## Rules

- Never edit files under `.luuna/` with write, edit or bash. The extension blocks it; use the tools.
- Intent belongs to the person. Read it, ask about it (`ask <id> "<question>"`), propose
  (`propose`, `sprout`); never try to accept, commit, adopt or act as a human.
- Plans, runs, explore, repos and publishing need the Luuna runtime, which this setup does not use.
  If the user asks for them, say they are not available here and offer the local equivalent
  (for a plan: `lu_tickets breakdown`; for a review: do it in this session).
- Deleting, archiving, compacting, pruning and doctor repairs require confirmation. The person can run `/luuna-sync` to commit the four store directories in the main checkout.
- Work against the current checkout. The human command `/luuna-repos` lists ready tickets from configured repositories. Start Pi in the target repository before claiming its work.
- The person can use `/luuna-ticket` to claim a ticket and prepare instructions, `/luuna-memory` to search Atlas and `/luuna-prompt` to insert a resolved Beacon prompt for review.
