# pi-luuna-extension

A [Pi](https://pi.dev) package that lets the agent use Luuna inside Pi: tickets, project memory,
prompts and intent. It talks only to the `lu` CLI's **local** verbs, which work on the repository's
`.luuna/` folder. It never uses the Luuna runtime (the local server on 127.0.0.1:4242) or the
desktop app, and it refuses any `lu` command that would start the runtime.

## What it adds to Pi

| Piece | What it does |
|---|---|
| **Tools** `lu_tickets`, `lu_memory`, `lu_prompts`, `lu_intent` | Run `lu <group> <verb> … --json` at the repository root and return lu's JSON. Only local verbs are offered. |
| **Context** | Before each run, adds one `<luuna>` section to the system prompt with what `lu prime` and `lu intent prime --hook` print (workflow, ready tickets, memory index, the owner's intent). Pi only re-sends it when it changes. |
| **Guards** | Before `write`, `edit` and `bash`, asks lu's own guards (`lu tickets guard`, `lu memory hook`, `lu intent guard`) and blocks what they refuse, such as hand edits to `.luuna/missions/*.jsonl` or `.luuna/roots/human/`. |
| **No-runtime guard** | Blocks bash commands that call a runtime verb (`lu plan …`, `lu run …`, `lu tickets list`, …), because those would quietly start the Luuna runtime. |
| **Memory on read** | When the agent reads a file with Atlas records anchored to it, the records are attached to the read result. |
| **Tool** `lu_config` | Read-only: audits AGENTS.md, CLAUDE.md, each store's `config.yaml`, the union-merge lines in `.gitattributes`, `.luuna/tui.json` and `.pi`, and names the `lu` command that fixes each finding. Works without `lu`. |
| **Footer** | `luuna · <repo> · 3 ready · local` |
| **Commands** (typed by you, never by the model) | `/luuna` status, `/luuna-init` create the stores, `/luuna-sync` commit `.luuna/` changes, `/luuna-prime` reload context, `/luuna-config` audit the setup |
| **Skills** | `luuna` (the work loop and rules) and `luuna-config` (what each configuration file does and how to change it) |
| **Prompts** | `/luuna-next` work the next ready ticket · `/luuna-ticket <description>` file well-formed tickets · `/luuna-expert <area>` create a memory domain seeded from the code · `/luuna-agent <job>` write a reusable agent prompt and store it in `lu prompts` · `/luuna-learn` record this session's lessons · `/luuna-setup` audit the setup and plan the fixes |

What stays human-only: committing `.luuna/` (`/luuna-sync`), deleting, archiving, compacting and
pruning (the tool asks you to confirm, and refuses without a UI), and every decision about intent
(the agent may only ask, note, propose and sprout, always as `agent:pi`).

What is **not** here, because it lives in the runtime's database: plans, runs (implement, review,
repair), explore, repos/orbit, baselines, publishing, Luuna ticket revisions and user-scope memory.

## Install

You need `lu` from Luuna (any build with `lu intent`, ADR 0080 or later) on your PATH, and Pi 1.3.0
or later (no Pi version is pinned).

```bash
pi install git:github.com/luuna-ai/pi-luuna-extension
# or, from a checkout:
pi install ./pi-luuna-extension
# or try it once without installing:
pi -e ./pi-luuna-extension/extensions/luuna/index.ts
```

If `lu` is somewhere else, set `LU_BIN=/path/to/lu` or pass `--lu-bin /path/to/lu`.
Change the agent's Intent identity with `--lu-agent agent:<name>` (default `agent:pi`).

If you already have an older hand-made `luuna` extension in `~/.pi/agent/extensions/`, remove it so
the two don't both register tools and commands.

## Driving it from another app

The extension works the same in Pi's RPC and print modes, so a host application (such as a Luuna
workbench side panel) can run Pi headless with this package and send it prompts:

```bash
pi --mode rpc -e /path/to/pi-luuna-extension
```

Without a UI, verbs that need a person's confirmation (delete, archive, compact, prune, sync) are
refused with a message rather than run; in RPC mode the host receives the confirmation as an
extension UI request and answers it. The prompts above are the ready-made actions such a host can
offer as buttons (`/luuna-ticket …`, `/luuna-expert …`, `/luuna-setup`).

## How it keeps the runtime out

- Every `lu` call is an argv array (no shell), run at the git root, with `LUUNA_URL`,
  `LUUNA_API_TOKEN`, `LUUNA_GITHUB_TOKEN` and `LUUNA_PI_AUTH_FILE` removed from its environment.
- Every verb the tools offer is checked by `lu --component-verb` in the tests, so a runtime verb can
  never be listed by mistake.
- Bash calls to `lu` are checked with the same probe before they run.
- The end-to-end test runs a real Pi session and checks that nothing was written to `$HOME`.

## Development

```bash
npm install
npm run check          # typecheck + tests (scripts/check.sh)
git config core.hooksPath .githooks   # run the checks before every push
```

There is no hosted CI. The tests use the real `lu` when it is on PATH (or `$LU_BIN`) and skip the
lu-backed tests otherwise. `test/sdk.test.ts` drives a real Pi session with Pi's scripted (faux)
model, so it needs no API key.

| File | Role |
|---|---|
| `extensions/luuna/index.ts` | The extension: events, commands, footer |
| `src/tools.ts` | The four tools |
| `src/verbs.ts` | Which verbs the model may call, which write, which need confirmation |
| `src/lu.ts` | Finding and running `lu`, the version check, the per-repo write queue |
| `src/guards.ts` | Translating Pi tool calls into lu's guard hooks |
| `src/bash.ts` | Finding `lu` calls in a bash command |
| `src/context.ts` | Building the `<luuna>` context section |
| `src/config.ts` | Auditing the repository's Luuna configuration (lu_config, /luuna-config) |
| `skills/luuna/SKILL.md` | What the agent reads when working with Luuna |
| `skills/luuna-config/SKILL.md` | What the agent reads when explaining or checking the setup |
