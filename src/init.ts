/**
 * /luuna-init: set a repository up so agents actually use Luuna, then prove it.
 *
 * Creating the .luuna/ stores is not a working setup on its own (ticket pi-luuna-extension-683c):
 * agents only pick Luuna up through their instruction files and, optionally, session hooks. So:
 *
 * 1. Stores: a store exists when its config.yaml does (config.ts storeState, the same rule as the
 *    audit). `lu <group> init` runs only for a missing or half-created store, never on an existing
 *    one: `lu prompts init` exits 1 and `lu intent init` exits 5 there. `lu prompts init` also
 *    refuses a half-created .luuna/beacon/, so that one is reported as an exact manual step.
 *    Missing union-merge lines of an existing store are restored without duplicates (mergeFix).
 * 2. Agent onboarding, always: AGENTS.md plus a CLAUDE.md pointer when neither exists (lu tickets
 *    onboard alone writes only CLAUDE.md, which Codex and Pi do not read), the pointer when only
 *    AGENTS.md exists, never overwriting a file; then lu tickets/memory/prompts onboard.
 * 3. Hooks, offered: Claude Code (default on) and Codex (default off). Both write only inside the
 *    repository (.claude/settings.json, .codex/config.toml).
 * 4. Pi is never registered per project here; the report gives the portable command instead.
 * 5. Verify: the store doctors, a non-empty `lu prime` and `lu intent prime --hook`, the hook checks,
 *    and an audit with no `warn`. The report keeps done, failed and pending human steps apart; the
 *    commit step comes from `git status`, so a rerun still asks for a setup that was never committed.
 *
 * planInit, applyInit, verifyInit and runInit take a Runner, so tests can fake lu.
 */
import type { ExtensionAPI, ExtensionContext, ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { execFile } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LuunaHost } from "./host.ts";
import type { LuResult } from "./lu.ts";
import {
  AGENTS_HEADING,
  auditConfig,
  CLAUDE_POINTER,
  CLAUDE_SETUP,
  claudeHooks,
  CODEX_SETUP,
  codexHook,
  type Fs,
  instructionFiles,
  mergeFix,
  missingMergeLines,
  PI_PACKAGE,
  realFs,
  STORES,
  storeFix,
  storeState,
} from "./config.ts";

/** Runs `lu <args>` at the repository root (host.run in Pi, a fake in tests). */
export type Runner = (args: readonly string[]) => Promise<LuResult>;

/** The setup paths with uncommitted changes, or undefined outside a Git work tree. */
export type Changes = (root: string) => Promise<string[] | undefined>;

export interface InitChoices {
  /** Install the Claude Code hooks (lu tickets/memory/intent setup claude). Default on. */
  claudeHooks: boolean;
  /** Install the Codex hook (lu memory setup codex). Default off. */
  codexHook: boolean;
}

export const DEFAULT_CHOICES: Readonly<InitChoices> = { claudeHooks: true, codexHook: false };

export type StoreState = "present" | "partial" | "missing";

/** What is already in place, read from the files without running anything. */
export interface InitState {
  root: string;
  stores: { dir: string; group: string; what: string; state: StoreState; missingMerge: string[] }[];
  agents: boolean;
  claude?: string;
  /** Every Claude Code hook for the four stores is installed. */
  claudeHooks: boolean;
  codexHook: boolean;
}

export interface Step {
  /** What the step does, in words for the person. */
  label: string;
  /** lu words to run, or a file to create (never overwriting) or append to. */
  lu?: string[];
  file?: { path: string; content: string; mode: "create" | "append" };
}

export interface InitPlan {
  root: string;
  choices: InitChoices;
  steps: Step[];
  /** Parts already set up, so the plan and the report can say so. */
  already: string[];
  /** What /luuna-init cannot do safely, as exact steps for the person. */
  manual: string[];
}

export interface Outcome {
  label: string;
  ok: boolean;
  /** lu's output, or the error, kept for failures. */
  output: string;
  /** The exact command that fixes a failure, when there is one. */
  fix?: string;
}

export interface InitReport {
  root: string;
  plan: InitPlan;
  steps: Outcome[];
  checks: Outcome[];
  /** Things only the person (or another tool) can do, as exact steps. */
  pending: string[];
  /** Every step and every check passed. Stores alone never make this true. */
  ok: boolean;
}

/** The paths a setup consists of, for the commit step. .claude/settings.local.json is never one. */
export const SETUP_PATHS = [
  ".luuna/missions",
  ".luuna/atlas",
  ".luuna/beacon",
  ".luuna/roots",
  "AGENTS.md",
  "CLAUDE.md",
  ".claude/CLAUDE.md",
  ".gitattributes",
  ".claude/settings.json",
  ".codex/config.toml",
];

export function inspectInit(root: string, fs: Fs = realFs): InitState {
  const attributes = fs.read(join(root, ".gitattributes")) ?? "";
  const stores = STORES.map((s) => {
    const state = storeState(root, s.dir, fs);
    return { dir: s.dir, group: s.group, what: s.what, state, missingMerge: state === "present" ? missingMergeLines(attributes, s.dir) : [] };
  });
  const files = instructionFiles(root, fs);
  const hooks = claudeHooks(root, fs, STORES.map((s) => s.dir));
  return { root, stores, agents: files.agents, claude: files.claude, claudeHooks: !hooks.invalid && !hooks.missing.length, codexHook: codexHook(root, fs) };
}

/** The manual step for a half-created .luuna/beacon/, which lu prompts init refuses. */
function beaconManual(): string {
  return (
    ".luuna/beacon/ exists without config.yaml, and lu prompts init refuses an existing folder. Move it aside and create the store: " +
    `${storeFix("beacon", "prompts", "partial")}. Then compare .luuna/beacon.partial with the new .luuna/beacon/, delete it, and run /luuna-init again.`
  );
}

export function planInit(state: InitState, choices: InitChoices = DEFAULT_CHOICES): InitPlan {
  const steps: Step[] = [];
  const already: string[] = [];
  const manual: string[] = [];
  const blocked = new Set<string>();
  for (const s of state.stores) {
    if (s.state === "partial" && s.dir === "beacon") {
      manual.push(beaconManual());
      blocked.add(s.group);
      continue;
    }
    if (s.state !== "present") {
      steps.push({
        label: s.state === "partial" ? `Finish the half-created ${s.group} store (.luuna/${s.dir}/ has no config.yaml)` : `Create the ${s.group} store (.luuna/${s.dir}/)`,
        lu: [s.group, "init"],
      });
      continue;
    }
    already.push(`${s.group} store (.luuna/${s.dir}/)`);
    if (!s.missingMerge.length) continue;
    const fix = mergeFix(s.dir, s.missingMerge);
    steps.push(
      fix.startsWith("lu ")
        ? { label: `Restore the merge rules for the ${s.group} store in .gitattributes (${fix})`, lu: fix.split(" ").slice(1) }
        : {
            label: `Add the missing merge rules for the ${s.group} store to .gitattributes`,
            file: { path: ".gitattributes", content: s.missingMerge.map((l) => `${l}\n`).join(""), mode: "append" },
          },
    );
  }
  if (!state.agents && !state.claude) {
    steps.push({ label: "Create AGENTS.md, the instructions Codex, Pi and most agents read", file: { path: "AGENTS.md", content: AGENTS_HEADING, mode: "create" } });
    steps.push({ label: "Create CLAUDE.md pointing Claude Code at AGENTS.md", file: { path: "CLAUDE.md", content: CLAUDE_POINTER, mode: "create" } });
  } else if (state.agents && !state.claude) {
    steps.push({ label: "Create CLAUDE.md pointing Claude Code at AGENTS.md", file: { path: "CLAUDE.md", content: CLAUDE_POINTER, mode: "create" } });
  } else {
    already.push([state.agents ? "AGENTS.md" : "", state.claude ?? ""].filter(Boolean).join(" and "));
  }
  for (const g of ["tickets", "memory", "prompts"]) {
    if (blocked.has(g)) continue;
    steps.push({ label: `Write the Luuna section into the agent instructions (lu ${g} onboard)`, lu: [g, "onboard"] });
  }
  if (state.claudeHooks) already.push("Claude Code hooks (.claude/settings.json)");
  else if (choices.claudeHooks) {
    for (const cmd of CLAUDE_SETUP) steps.push({ label: `Install Claude Code hooks (${cmd})`, lu: cmd.split(" ").slice(1) });
  }
  if (state.codexHook) already.push("Codex hook (.codex/config.toml)");
  else if (choices.codexHook) steps.push({ label: `Install the Codex hook (${CODEX_SETUP})`, lu: CODEX_SETUP.split(" ").slice(1) });
  return {
    root: state.root,
    choices: { claudeHooks: state.claudeHooks || choices.claudeHooks, codexHook: state.codexHook || choices.codexHook },
    steps,
    already,
    manual,
  };
}

const clean = (r: LuResult) => (r.stdout + (r.stderr ? `\n${r.stderr}` : "")).trim() || `exit ${r.code}${r.timedOut ? " (timed out)" : ""}`;

export async function applyInit(plan: InitPlan, run: Runner, fs: Fs = realFs): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const step of plan.steps) {
    if (step.lu) {
      const r = await run(step.lu);
      out.push({ label: step.label, ok: r.code === 0 && !r.timedOut, output: clean(r) });
      continue;
    }
    const file = step.file!;
    const path = join(plan.root, file.path);
    try {
      if (file.mode === "create") {
        // "wx": never overwrite, even if the file appeared after the plan was made.
        writeFileSync(path, file.content, { flag: "wx" });
      } else {
        // Append only the lines still missing now, so a line is never written twice.
        const current = fs.read(path) ?? "";
        const norm = (l: string) => l.trim().split(/\s+/).join(" ");
        const have = new Set(current.split(/\r?\n/).map(norm));
        const lines = file.content.split("\n").filter((l) => l.trim() && !have.has(norm(l)));
        if (lines.length) appendFileSync(path, (current && !current.endsWith("\n") ? "\n" : "") + lines.map((l) => `${l}\n`).join(""));
      }
      out.push({ label: step.label, ok: true, output: "" });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      out.push(
        code === "EEXIST"
          ? { label: `${step.label}: ${file.path} already exists, left unchanged`, ok: true, output: "" }
          : { label: step.label, ok: false, output: e instanceof Error ? e.message : String(e) },
      );
    }
  }
  return out;
}

export async function verifyInit(plan: InitPlan, run: Runner, fs: Fs = realFs): Promise<Outcome[]> {
  const root = plan.root;
  const checks: Outcome[] = [];
  const lu = async (label: string, args: string[], nonEmpty = false) => {
    const r = await run(args);
    const ok = r.code === 0 && !r.timedOut && (!nonEmpty || r.stdout.trim().length > 0);
    const empty = r.code === 0 && !r.timedOut && !r.stdout.trim();
    const why = ok ? `${r.stdout.trim().length} characters` : empty ? `printed nothing${r.stderr.trim() ? `: ${r.stderr.trim()}` : ""}` : clean(r);
    checks.push({ label: nonEmpty && ok ? `${label} (${why})` : label, ok, output: ok ? "" : why });
  };
  const present = (dir: string) => storeState(root, dir, fs) === "present";
  for (const s of STORES) {
    const state = storeState(root, s.dir, fs);
    if (state !== "present") {
      checks.push({ label: `The ${s.group} store exists (.luuna/${s.dir}/config.yaml)`, ok: false, output: `No .luuna/${s.dir}/config.yaml.`, fix: storeFix(s.dir, s.group, state) });
    }
  }
  for (const s of STORES.filter((s) => s.dir !== "roots")) {
    if (present(s.dir)) await lu(`lu ${s.group} doctor passes`, [s.group, "doctor"]);
  }
  await lu("lu prime prints the session context", ["prime"], true);
  if (present("roots")) await lu("lu intent prime --hook prints the owner's intent", ["intent", "prime", "--hook"], true);
  if (plan.choices.claudeHooks) await lu("Claude Code hooks are installed (lu memory setup --check claude)", ["memory", "setup", "--check", "claude"]);
  if (plan.choices.codexHook) await lu("The Codex hook is installed (lu memory setup --check codex)", ["memory", "setup", "--check", "codex"]);
  const warns = auditConfig(root, fs).findings.filter((f) => f.severity === "warn");
  checks.push({
    label: "The configuration audit has no problems (lu_config audit)",
    ok: warns.length === 0,
    output: warns.map((f) => f.message + (f.fix ? `\n  fix: ${f.fix}` : "")).join("\n"),
    fix: warns.length && warns.every((f) => f.fix) ? warns.map((f) => f.fix).join(" && ") : undefined,
  });
  return checks;
}

/** Parse `git status --porcelain=v1 -z` into the setup paths that have changes. */
export function changedSetupPaths(porcelain: string, paths: readonly string[] = SETUP_PATHS): string[] {
  const entries = porcelain.split("\0");
  const hit = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.length < 4) continue;
    const path = entry.slice(3);
    if (entry[0] === "R" || entry[0] === "C") i++; // the next entry is the rename's source
    for (const p of paths) if (path === p || path.startsWith(`${p}/`)) hit.add(p);
  }
  return paths.filter((p) => hit.has(p));
}

/** `git status` for the setup paths: what still needs committing, whoever changed it. */
export const gitChanges: Changes = (root) =>
  new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
    execFile(
      "git",
      ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...SETUP_PATHS],
      { cwd: root, env, timeout: 15_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (error, stdout) => resolve(error ? undefined : changedSetupPaths(stdout)),
    );
  });

export function commitCommand(paths: readonly string[]): string {
  const list = paths.join(" ");
  return `git add -- ${list} && git commit -m "Set up Luuna" -- ${list}`;
}

export function pendingSteps(
  plan: InitPlan,
  outcomes: readonly Outcome[],
  changed: readonly string[] | undefined,
  newHooks: { claude: boolean; codex: boolean },
): string[] {
  const pending = [...plan.manual];
  const failed = outcomes.filter((o) => !o.ok);
  if (failed.some((o) => !o.fix)) pending.push("Fix the failed items above, then run /luuna-init again: it only redoes what is missing.");
  for (const o of failed) {
    if (o.fix && !pending.some((p) => p.includes(o.fix!))) pending.push(`${o.label}: run ${o.fix}, then /luuna-init again.`);
  }
  if (changed?.length) {
    pending.push(
      `Review and commit the setup so other checkouts and teammates get it: ${commitCommand(changed)}. ` +
        "(/luuna-sync commits only the .luuna/ stores; AGENTS.md, CLAUDE.md, .gitattributes, .claude/settings.json and .codex/config.toml need git add.)",
    );
  }
  if (newHooks.claude) pending.push("Start a new Claude Code session in this repository: hooks load when a session starts, and they run lu from PATH.");
  if (newHooks.codex) pending.push("Start a new Codex session in this repository to load its hook (not tested end to end by /luuna-init).");
  pending.push(
    `Optional, Pi: this extension is usually installed once for your user (pi install ${PI_PACKAGE}). To pin it to this project instead, run ` +
      `pi install -l ${PI_PACKAGE} and trust the project in Pi. Do not use pi install -l with a local path: it records a path that exists only on your machine.`,
  );
  return pending;
}

export async function executePlan(plan: InitPlan, run: Runner, fs: Fs = realFs, changes: Changes = gitChanges): Promise<InitReport> {
  const steps = await applyInit(plan, run, fs);
  const checks = await verifyInit(plan, run, fs);
  const ok = !plan.manual.length && steps.every((s) => s.ok) && checks.every((c) => c.ok);
  const ran = (prefix: string) => plan.steps.some((s, i) => s.lu?.join(" ").startsWith(prefix) && steps[i]?.ok);
  // Never suggest committing a half-created store; the manual step for it comes first.
  const changed = (await changes(plan.root))?.filter((p) => !p.startsWith(".luuna/") || storeState(plan.root, p.slice(7), fs) === "present");
  const pending = pendingSteps(plan, [...steps, ...checks], changed, {
    claude: ran("tickets setup claude"),
    codex: ran("memory setup codex"),
  });
  return { root: plan.root, plan, steps, checks, pending, ok };
}

/** Inspect, plan, apply and verify in one call. */
export async function runInit(root: string, choices: InitChoices, run: Runner, fs: Fs = realFs, changes: Changes = gitChanges): Promise<InitReport> {
  return executePlan(planInit(inspectInit(root, fs), choices), run, fs, changes);
}

/** A step as the command a person would type, for the plan and the no-UI refusal. */
export function asCommand(step: Step): string {
  if (step.lu) return `lu ${step.lu.join(" ")}`;
  const f = step.file!;
  const text = f.content.replace(/\n$/, "").split("\n").join("\\n");
  return `printf '${text}\\n' ${f.mode === "create" ? ">" : ">>"} ${f.path}`;
}

export function formatPlan(plan: InitPlan): string {
  const lines = [`In ${plan.root}:`];
  plan.steps.forEach((s, i) => lines.push(`  ${i + 1}. ${s.label}${s.lu ? "" : `\n     ${asCommand(s)}`}`));
  if (plan.already.length) lines.push("", `Already in place: ${plan.already.join(", ")}.`);
  if (plan.manual.length) lines.push("", "Needs you (not done here):", ...plan.manual.map((m) => `  - ${m}`));
  lines.push(
    "",
    `Claude Code hooks: ${plan.choices.claudeHooks ? "yes" : "no"}. Codex hook: ${plan.choices.codexHook ? "yes" : "no"}.`,
    "Then verify: store doctors, lu prime, the hook checks and the configuration audit.",
    "Not done here: committing, and registering Pi for this project (the report says how).",
  );
  return lines.join("\n");
}

const tail = (text: string, n = 12) => {
  const lines = text.trim().split("\n");
  return (lines.length > n ? ["…", ...lines.slice(-n)] : lines).map((l) => `      ${l}`).join("\n");
};

export function formatInitReport(report: InitReport): string {
  const all = [...report.steps, ...report.checks];
  const failed = all.filter((o) => !o.ok);
  const lines = [
    report.ok
      ? `Luuna is set up in ${report.root}, and verified.`
      : failed.length
        ? `Luuna setup in ${report.root} is NOT complete: ${failed.length} item${failed.length === 1 ? "" : "s"} failed.`
        : `Luuna setup in ${report.root} is NOT complete: it needs the steps below.`,
  ];
  const done = all.filter((o) => o.ok);
  if (done.length) lines.push("", "Done:", ...done.map((o) => `  ✓ ${o.label}`));
  if (report.plan.already.length) lines.push("", "Already in place:", ...report.plan.already.map((a) => `  · ${a}`));
  if (failed.length) lines.push("", "Failed:", ...failed.map((o) => `  ✗ ${o.label}${o.output ? `\n${tail(o.output)}` : ""}${o.fix && !o.output.includes(o.fix) ? `\n      fix: ${o.fix}` : ""}`));
  lines.push("", "Still to do by you:", ...report.pending.map((p, i) => `  ${i + 1}. ${p}`));
  return lines.join("\n");
}

/** The message when there is no UI to ask with: the same setup, as commands to run by hand. */
export function refusal(state: InitState): string {
  const plan = planInit(state, DEFAULT_CHOICES);
  return [
    "luuna: /luuna-init asks which setup you want, so it needs Pi's interactive or RPC mode. To set this repository up by hand, run from " +
      `${state.root}:`,
    ...plan.steps.map((s) => `  ${asCommand(s)}`),
    ...plan.manual.map((m) => `  First: ${m}`),
    ...(state.codexHook ? [] : [`  ${CODEX_SETUP}    (optional: the Codex hook)`]),
    "Then check: lu tickets doctor, lu memory doctor, lu prompts doctor, lu prime (must print context), lu memory setup --check claude.",
  ].join("\n");
}

const CLAUDE_TITLE =
  "Claude Code hooks: load the Luuna context when a session starts and guard the stores (writes .claude/settings.json in this repository)";
const CLAUDE_OPTIONS = ["Install (recommended)", "Skip"];
const CODEX_TITLE = "Codex hook: load the Luuna context when a Codex session starts (writes .codex/config.toml in this repository)";
const CODEX_OPTIONS = ["Skip", "Install"];

/**
 * Ask which optional hooks to install. The first option is the default. Only select() is used, which
 * Pi's RPC mode forwards to the host; undefined means the person cancelled.
 */
export async function askChoices(
  ui: Pick<ExtensionUIContext, "select">,
  state: InitState,
  signal?: AbortSignal,
): Promise<InitChoices | undefined> {
  const choices: InitChoices = { ...DEFAULT_CHOICES };
  if (!state.claudeHooks) {
    const a = await ui.select(CLAUDE_TITLE, CLAUDE_OPTIONS, { signal });
    if (a === undefined) return undefined;
    choices.claudeHooks = a === CLAUDE_OPTIONS[0];
  }
  if (!state.codexHook) {
    const a = await ui.select(CODEX_TITLE, CODEX_OPTIONS, { signal });
    if (a === undefined) return undefined;
    choices.codexHook = a === CODEX_OPTIONS[1];
  }
  return choices;
}

/** Tell the person, also when there is no UI (print and json modes drop notify), on stderr. */
function say(ctx: ExtensionContext, text: string, level: "info" | "warning") {
  if (!ctx.hasUI) process.stderr.write(`${text}\n`);
  ctx.ui.notify(text, level);
}

export function registerInit(pi: ExtensionAPI, host: LuunaHost): void {
  pi.registerCommand("luuna-init", {
    description:
      "Set this repository up for Luuna: missing stores, agent instructions, optional Claude Code and Codex hooks; then verify and report",
    handler: async (_args, ctx) => {
      const blocked = host.blocked(ctx);
      if (blocked) return say(ctx, `luuna: ${blocked}`, "warning");
      const root = await host.root(ctx);
      const state = inspectInit(root);
      if (!ctx.hasUI) return say(ctx, refusal(state), "warning");
      const choices = await askChoices(ctx.ui, state, ctx.signal);
      if (!choices) return ctx.ui.notify("luuna: setup cancelled; nothing changed.", "info");
      const plan = planInit(state, choices);
      if (!(await ctx.ui.confirm("Set up Luuna here?", formatPlan(plan), { signal: ctx.signal }))) {
        return ctx.ui.notify("luuna: setup cancelled; nothing changed.", "info");
      }
      const report = await executePlan(plan, (args) => host.run(ctx, args, { signal: ctx.signal }));
      await host.refresh(ctx);
      ctx.ui.notify(formatInitReport(report), report.ok ? "info" : "warning");
    },
  });
}
