/**
 * The four model-facing tools: lu_tickets, lu_memory, lu_prompts and lu_intent.
 * Each takes a verb (only local verbs, see verbs.ts) and that verb's own arguments, runs
 * `lu <group> <verb> … --json` at the repository root, and returns lu's JSON.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type LuResult, LocalVerbProbe, RepoLock } from "./lu.ts";
import { hasStore, STORE, type Workspace } from "./workspace.ts";
import { forbiddenArg, type Group, ruleFor, VERBS } from "./verbs.ts";

export interface ToolEnv {
  client(): { lu?: LocalVerbProbe; problem?: string };
  workspace(cwd: string): Promise<Workspace>;
  lock: RepoLock;
  agentName(): string;
  afterWrite(ctx: ExtensionContext): Promise<void>;
}

const ABOUT: Record<Group, { label: string; what: string; snippet: string; guideline: string }> = {
  tickets: {
    label: "lu tickets",
    what: "Work items (Missions) in .luuna/missions/: find ready work, claim, update, close, dependencies, labels, breakdowns.",
    snippet: "Find, claim, update and close the repository's tickets (lu tickets)",
    guideline:
      "Use lu_tickets for all ticket work (ready → claim → update/close); never edit .luuna/missions/ files directly.",
  },
  memory: {
    label: "lu memory",
    what: "Project expertise (Atlas) in .luuna/atlas/: search and read records before changing code, record what a future agent would get wrong.",
    snippet: "Search, read and record project expertise (lu memory)",
    guideline:
      "Use lu_memory search/prime --files before editing unfamiliar code, and lu_memory record for durable lessons; never edit .luuna/atlas/ directly.",
  },
  prompts: {
    label: "lu prompts",
    what: "Versioned structured prompts (Beacon) in .luuna/beacon/: query, show, resolve, create, update, emit.",
    snippet: "Read and maintain the repository's versioned prompts (lu prompts)",
    guideline: "Use lu_prompts to change prompts, then lu_prompts emit; never edit emitted prompt files or .luuna/beacon/ directly.",
  },
  intent: {
    label: "lu intent",
    what:
      "The human's intent (why the project exists) in .luuna/roots/. Read it with list/view/context/queue; as the agent you may only ask, note, propose, sprout and heading. Only the person decides.",
    snippet: "Read the project's intent and ask or propose about it (lu intent)",
    guideline:
      "Use lu_intent to read intent and to ask/propose/sprout; never write .luuna/roots/human/ and never act as a human.",
  },
};

const PLAIN_TEXT_VERBS = new Set(["prime"]);

function wantsJson(verb: string, args: readonly string[]): boolean {
  return !PLAIN_TEXT_VERBS.has(verb) && !args.includes("--json") && !args.includes("--help") && !args.includes("-h");
}

function rejectsJsonFlag(r: LuResult): boolean {
  return /(unknown|unexpected|unrecognized)[^\n]*--json|--json[^\n]*(unknown|not (supported|recognized))/i.test(
    r.stdout + r.stderr,
  );
}

export function failed(r: LuResult): boolean {
  if (r.code !== 0 || r.timedOut) return true;
  try {
    const j = JSON.parse(r.stdout) as { success?: boolean; error?: unknown };
    return j.success === false || (j.success === undefined && j.error !== undefined);
  } catch {
    return false;
  }
}

function render(r: LuResult): { text: string; truncated: boolean } {
  let text = r.stdout.trim();
  if (r.stderr.trim()) text += (text ? "\n\n" : "") + "[stderr]\n" + r.stderr.trim();
  if (r.timedOut) text += "\n\n[lu timed out]";
  if (!text) text = r.code === 0 ? "(done, no output)" : `(lu exited ${r.code} with no output)`;
  const t = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (!t.truncated) return { text, truncated: false };
  const dir = mkdtempSync(join(tmpdir(), "pi-luuna-"));
  const file = join(dir, "output.txt");
  writeFileSync(file, text);
  return {
    text:
      t.content +
      `\n\n[Output truncated: ${t.outputLines} of ${t.totalLines} lines (${formatSize(t.outputBytes)} of ${formatSize(t.totalBytes)}). Full output: ${file}]`,
    truncated: true,
  };
}

export function registerLuTools(pi: ExtensionAPI, env: ToolEnv): void {
  for (const group of Object.keys(VERBS) as Group[]) {
    const rules = VERBS[group];
    const verbs = Object.keys(rules);
    const about = ABOUT[group];
    pi.registerTool({
      name: `lu_${group}`,
      label: about.label,
      description:
        `${about.what} Runs \`lu ${group} <verb> [args…] --json\` in the repository root with no Luuna runtime. ` +
        `Verbs: ${verbs.join(", ")}. Pass the verb's own flags in args exactly as on the command line ` +
        `(e.g. verb "new-issue", args ["--title", "Fix login", "--type", "bug"]); args ["--help"] shows a verb's flags. ` +
        `Output over ${formatSize(DEFAULT_MAX_BYTES)} or ${DEFAULT_MAX_LINES} lines is cut and saved to a file.`,
      promptSnippet: about.snippet,
      promptGuidelines: [about.guideline],
      parameters: Type.Object({
        verb: StringEnum(verbs as [string, ...string[]], { description: `The lu ${group} verb` }),
        args: Type.Optional(Type.Array(Type.String(), { description: "Arguments and flags after the verb" })),
        stdin: Type.Optional(Type.String({ description: "Text to pipe to lu on stdin, for verbs that read it" })),
      }),
      executionMode: "sequential",
      async execute(_id, params, signal, _onUpdate, ctx) {
        const verb = params.verb as string;
        const args = params.args ?? [];
        const rule = ruleFor(group, verb, args);
        const fail = (text: string) => ({
          content: [{ type: "text" as const, text }],
          details: { argv: [group, verb, ...args], code: -1 },
          isError: true,
        });
        if (!rule) return fail(`lu ${group} ${verb} is not available to the agent here.`);
        if (!ctx.isProjectTrusted()) return fail("Trust this project in Pi to enable its Luuna stores.");
        const { lu, problem } = env.client();
        if (!lu) return fail(`lu is not available: ${problem ?? "not found"}.`);
        const ws = await env.workspace(ctx.cwd);
        const root = ws.root;
        const helpOnly = args.length === 1 && (args[0] === "--help" || args[0] === "-h");
        if (verb !== "init" && !helpOnly && !hasStore(root, group)) {
          return fail(`No ${STORE[group]}/config.yaml in ${root}. Use /luuna-init to create the missing stores.`);
        }
        const bad = forbiddenArg(args, env.agentName());
        if (bad) return fail(`Refused ${bad}. This Pi session acts as ${env.agentName()}.`);
        if (rule.confirm && !helpOnly) {
          if (!ctx.hasUI) return fail(`lu ${group} ${verb} needs a person to confirm, and this session has no UI.`);
          const ok = await ctx.ui.confirm(`Allow lu ${group} ${verb}?`, `${root}\nlu ${[group, verb, ...args].join(" ")}`);
          if (!ok) return fail(`The person declined lu ${group} ${verb}.`);
        }
        const agent = rule.agent ? env.agentName() : undefined;
        const call = async () => {
          let argv = [group, verb, ...args];
          if (rule.asFlag && !args.some((a) => a === "--as" || a.startsWith("--as="))) argv.push("--as", env.agentName());
          if (wantsJson(verb, args)) argv.push("--json");
          let r = await lu.run(argv, { cwd: root, stdin: params.stdin, signal, agent });
          if (argv.at(-1) === "--json" && failed(r) && rejectsJsonFlag(r)) {
            argv = argv.slice(0, -1);
            r = await lu.run(argv, { cwd: root, stdin: params.stdin, signal, agent });
          }
          return { r, argv };
        };
        const { r, argv } = rule.writes ? await env.lock.run(ws.commonDir ?? root, call) : await call();
        const isError = failed(r);
        if (rule.writes && !isError) await env.afterWrite(ctx).catch(() => {});
        const out = render(r);
        return {
          content: [{ type: "text" as const, text: out.text }],
          details: { argv, code: r.code },
          isError,
        };
      },
    });
  }
}
