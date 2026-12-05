/**
 * The four model-facing tools: lu_tickets, lu_memory, lu_prompts and lu_intent.
 * Each takes a verb (only local verbs, see verbs.ts) and that verb's own arguments, runs
 * `lu <group> <verb> … --json` at the repository root, and returns lu's JSON.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type LuResult, LocalVerbProbe, RepoLock } from "./lu.ts";
import { hasStore, STORE, workspace, type Workspace } from "./workspace.ts";
import { forbiddenArg, type Group, ruleFor, VERBS } from "./verbs.ts";
import { auditConfig, formatReport, readable } from "./config.ts";

export interface ToolEnv {
  /** The local-verb client when lu passed the handshake, or why there is none. */
  client(): { lu?: LocalVerbProbe; problem?: string };
  /** The checkout (git top level, or the folder itself) for a working directory. */
  workspace(cwd: string): Promise<Workspace>;
  /** Serialises store writes per checkout (keyed by the git common dir, so linked worktrees share it). */
  lock: RepoLock;
  /** The session's agent:<name> identity; throws when the configured identity is not one. */
  agentName(): string;
  /** Called after a write succeeds, e.g. to refresh the footer. */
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
        let identity: string;
        try {
          identity = env.agentName();
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
        const bad = forbiddenArg(args, identity);
        if (bad) return fail(`Refused ${bad}. This Pi session acts as ${identity}.`);
        if (rule.confirm && !helpOnly) {
          if (!ctx.hasUI) return fail(`lu ${group} ${verb} needs a person to confirm, and this session has no UI.`);
          const ok = await ctx.ui.confirm(`Allow lu ${group} ${verb}?`, `${root}\nlu ${[group, verb, ...args].join(" ")}`);
          if (!ok) return fail(`The person declined lu ${group} ${verb}.`);
        }
        const agent = rule.agent ? identity : undefined;
        const call = async () => {
          let argv = [group, verb, ...args];
          if (rule.asFlag && !args.some((a) => a === "--as" || a.startsWith("--as="))) argv.push("--as", identity);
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

/**
 * lu_config: read-only. `audit` lists the repository's Luuna configuration files and what to fix,
 * each with the lu command that fixes it; `read` shows one of those files. It never writes, so a
 * side agent can explain and check a setup and leave the changes to lu or the person. It runs no lu
 * and only reads files, so it works without lu and in a project Pi does not trust yet.
 */
export function registerConfigTool(pi: ExtensionAPI, checkout: (cwd: string) => Promise<Workspace> = workspace): void {
  pi.registerTool({
    name: "lu_config",
    label: "lu config",
    description:
      "Explain and check how this repository is set up for Luuna, without changing anything. " +
      'action "audit" lists AGENTS.md, CLAUDE.md, each .luuna store\'s config.yaml, the union-merge lines in .gitattributes, ' +
      ".luuna/tui.json and .pi, with findings and the lu command that fixes each. " +
      'action "read" with path shows one of those files.',
    promptSnippet: "Audit or read this repository's Luuna configuration (lu_config)",
    promptGuidelines: [
      "Use lu_config audit when the user asks how Luuna is configured here, why agents miss context, or what to set up next; report each finding with its fix command and let the user decide.",
    ],
    parameters: Type.Object({
      action: StringEnum(["audit", "read"] as const, { description: "audit, or read one file" }),
      path: Type.Optional(Type.String({ description: "For read: AGENTS.md, CLAUDE.md, .gitattributes, .luuna/<store>/config.yaml, .luuna/tui.json or .pi/settings.json" })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const { root } = await checkout(ctx.cwd);
      if (params.action === "audit") {
        const report = auditConfig(root);
        return { content: [{ type: "text" as const, text: formatReport(report) }], details: undefined };
      }
      const file = params.path ? readable(root, params.path) : undefined;
      if (!file) {
        return {
          content: [{ type: "text" as const, text: `lu_config read shows only Luuna configuration files; ${params.path ?? "(no path)"} is not one.` }],
          details: undefined,
          isError: true,
        };
      }
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        return { content: [{ type: "text" as const, text: `${params.path} does not exist.` }], details: undefined, isError: true };
      }
      return { content: [{ type: "text" as const, text: render({ code: 0, stdout: text, stderr: "", timedOut: false } as LuResult).text }], details: undefined };
    },
  });
}
