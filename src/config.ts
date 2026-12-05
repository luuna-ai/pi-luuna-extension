/**
 * Luuna's configuration surface in one repository, read without running anything: the agent
 * instruction files (AGENTS.md, CLAUDE.md), each store's config.yaml, the union-merge lines in
 * .gitattributes, the agent hooks (.claude/settings.json, .codex/config.toml), the workbench's
 * project settings (.luuna/tui.json) and Pi's project folder.
 *
 * `auditConfig` turns that into findings a person can act on, each naming the lu command that
 * fixes it. The rules mirror the luuna repository's ADR 0086 (one Luuna section, rule R86 for which
 * file gets it) and ADR 0092 (stores survive union merges). Nothing here writes. /luuna-init
 * (src/init.ts) reads the same helpers to plan, and requires an audit with no `warn` to finish.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export const STORES = [
  { dir: "missions", group: "tickets", what: "tickets" },
  { dir: "atlas", group: "memory", what: "project expertise" },
  { dir: "beacon", group: "prompts", what: "versioned prompts" },
  { dir: "roots", group: "intent", what: "the owner's intent" },
] as const;

export type StoreDir = (typeof STORES)[number]["dir"];

const words = (s: string) => s.trim().split(/\s+/).join(" ");

/** Every union-merge line `lu <group> init` writes (ADR 0092), by store, as lu wrote them on 2026-12-05. */
export const UNION_LINES: Record<string, string[]> = {
  missions: [
    ".luuna/missions/issues.jsonl merge=union",
    ".luuna/missions/templates.jsonl merge=union",
    ".luuna/missions/plans.jsonl merge=union",
  ],
  atlas: [".luuna/atlas/expertise/*.jsonl merge=union"],
  beacon: [
    ".luuna/beacon/prompts.jsonl merge=union",
    ".luuna/beacon/schemas.jsonl merge=union",
    ".luuna/beacon/artifacts.jsonl merge=union",
  ],
  roots: [".luuna/roots/*.jsonl merge=union"],
};

/** A store's union-merge lines that .gitattributes lacks, compared line by line (spacing ignored). */
export function missingMergeLines(attributes: string, dir: string): string[] {
  const have = new Set(attributes.split(/\r?\n/).map(words));
  return (UNION_LINES[dir] ?? []).filter((line) => !have.has(words(line)));
}

/**
 * How to restore a store's missing union-merge lines. Re-running `lu tickets init` and
 * `lu memory init` on an existing store writes back only the missing lines; `lu prompts init`
 * (exit 1) and `lu intent init` (exit 5) refuse an existing store, so those lines are appended.
 */
export function mergeFix(dir: string, missing: readonly string[]): string {
  if (dir === "missions") return "lu tickets init";
  if (dir === "atlas") return "lu memory init";
  return `printf '${missing.join("\\n")}\\n' >> .gitattributes`;
}

/** A store exists when its config.yaml does; a folder without one is half-created. */
export function storeState(root: string, dir: string, fs: Fs = realFs): "present" | "partial" | "missing" {
  if (fs.exists(join(root, ".luuna", dir, "config.yaml"))) return "present";
  return fs.exists(join(root, ".luuna", dir)) ? "partial" : "missing";
}

/**
 * How to create a store. On a half-created folder `lu tickets init`, `lu memory init` and
 * `lu intent init` finish it, but `lu prompts init` refuses any existing .luuna/beacon/ (exit 1),
 * so that folder has to be moved aside first.
 */
export function storeFix(dir: string, group: string, state: "partial" | "missing"): string {
  if (state === "partial" && dir === "beacon") return "mv .luuna/beacon .luuna/beacon.partial && lu prompts init";
  return `lu ${group} init`;
}

/** The commands that install Claude Code hooks for every store (each writes only .claude/settings.json). */
export const CLAUDE_SETUP = ["lu tickets setup claude", "lu memory setup claude", "lu intent setup claude --project"] as const;
/** The command that installs the Codex session-start hook (writes only .codex/config.toml). */
export const CODEX_SETUP = "lu memory setup codex";
/** The portable source for registering this extension in a project's .pi/settings.json. */
export const PI_PACKAGE = "git:github.com/luuna-ai/pi-luuna-extension";

/** One Claude Code hook a `lu … setup claude` command installs. */
export interface ClaudeHook {
  event: "SessionStart" | "PreToolUse";
  command: string;
  /** What it does, for a finding. */
  what: string;
  /** The stores that make it expected (any of them). */
  stores: readonly StoreDir[];
  /** The command that installs it. */
  setup: (typeof CLAUDE_SETUP)[number];
}

export const CLAUDE_HOOKS: readonly ClaudeHook[] = [
  { event: "SessionStart", command: "lu prime", what: "loads the Luuna context when a session starts", stores: ["missions", "atlas"], setup: "lu tickets setup claude" },
  { event: "PreToolUse", command: "lu tickets guard", what: "refuses hand edits to .luuna/missions/", stores: ["missions"], setup: "lu tickets setup claude" },
  { event: "PreToolUse", command: "lu memory hook", what: "attaches file expertise and guards .luuna/atlas/", stores: ["atlas"], setup: "lu memory setup claude" },
  { event: "SessionStart", command: "lu intent prime --hook", what: "loads the owner's intent when a session starts", stores: ["roots"], setup: "lu intent setup claude --project" },
  { event: "PreToolUse", command: "lu intent guard", what: "keeps agents out of human intent", stores: ["roots"], setup: "lu intent setup claude --project" },
];

export interface ClaudeHookStatus {
  /** .claude/settings.json exists. */
  settings: boolean;
  /** It exists but is not a JSON object Claude Code can read. */
  invalid: boolean;
  /** Hooks expected for the given stores. */
  expected: ClaudeHook[];
  /** The expected hooks that are not installed. */
  missing: ClaudeHook[];
  /** The setup commands that install the missing hooks, in CLAUDE_SETUP order. */
  fixes: string[];
}

/** Every hook command in a Claude Code settings object, by event; undefined when it is not one. */
export function claudeHookCommands(text: string): Map<string, string[]> | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const out = new Map<string, string[]>();
  const hooks = (parsed as { hooks?: unknown }).hooks;
  if (!hooks || typeof hooks !== "object") return out;
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const list = (group as { hooks?: unknown } | null)?.hooks;
      if (!Array.isArray(list)) continue;
      for (const h of list) {
        const command = (h as { command?: unknown } | null)?.command;
        if (typeof command === "string") out.set(event, [...(out.get(event) ?? []), words(command)]);
      }
    }
  }
  return out;
}

/**
 * Which Luuna hooks .claude/settings.json installs, for the stores given (default: the stores
 * that exist). A command matches as written by lu (`lu prime`) or with lu's absolute path.
 */
export function claudeHooks(root: string, fs: Fs = realFs, stores?: readonly string[]): ClaudeHookStatus {
  const present = stores ?? STORES.filter((s) => storeState(root, s.dir, fs) === "present").map((s) => s.dir);
  const expected = CLAUDE_HOOKS.filter((h) => h.stores.some((s) => present.includes(s)));
  const text = fs.read(join(root, ".claude/settings.json"));
  const commands = text === undefined ? new Map<string, string[]>() : claudeHookCommands(text);
  const has = (h: ClaudeHook) =>
    (commands?.get(h.event) ?? []).some((c) => c === h.command || c.endsWith(`/${h.command}`));
  const missing = expected.filter((h) => !has(h));
  // `lu prime` comes from the tickets setup, or from the memory setup when there is no tickets store.
  const needed = new Set(
    missing.map((h) => (h.command === "lu prime" && !present.includes("missions") ? "lu memory setup claude" : h.setup)),
  );
  const fixes = CLAUDE_SETUP.filter((s) => needed.has(s));
  return { settings: text !== undefined, invalid: text !== undefined && !commands, expected, missing, fixes };
}

/** Whether .codex/config.toml enables Codex hooks and runs `lu prime` at session start. */
export function codexHook(root: string, fs: Fs = realFs): boolean {
  const text = fs.read(join(root, ".codex/config.toml")) ?? "";
  return /^\s*codex_hooks\s*=\s*true\b/m.test(text) && /\[\[hooks\.SessionStart/.test(text) && /^\s*command\s*=\s*"lu prime"/m.test(text);
}

/** Package sources in .pi/settings.json that name this extension. */
export function piSources(root: string, fs: Fs = realFs): string[] {
  const text = fs.read(join(root, ".pi/settings.json"));
  if (text === undefined) return [];
  try {
    const packages = (JSON.parse(text) as { packages?: unknown }).packages;
    if (!Array.isArray(packages)) return [];
    return packages
      .map((p) => (typeof p === "string" ? p : typeof (p as { source?: unknown })?.source === "string" ? (p as { source: string }).source : ""))
      .filter((s) => s.includes("pi-luuna-extension"));
  } catch {
    return [];
  }
}

/** Whether a Pi package source is a path on this machine rather than npm, git or a URL. */
export function isLocalSource(source: string): boolean {
  return !/^(npm:|git:|git\+|https?:|ssh:|git@)/.test(source);
}

export const SECTION_START = "<!-- luuna:start -->";
/** What /luuna-init writes when a repository has no instruction file, as a shell command. */
export const AGENTS_HEADING = "# Agent instructions\n";
export const CLAUDE_POINTER = "@AGENTS.md\n";
const NEW_INSTRUCTIONS = "printf '# Agent instructions\\n' > AGENTS.md && printf '@AGENTS.md\\n' > CLAUDE.md";
const OLD_MARKERS = ["<!-- missions:start -->", "<!-- seeds:start -->", "<!-- luuna-atlas:start -->", "<!-- mulch:start -->", "<!-- luuna-beacon:start -->"];

export type Severity = "ok" | "info" | "warn";

export interface Finding {
  severity: Severity;
  subject: string;
  message: string;
  /** The command that fixes it, when there is one. */
  fix?: string;
}

export interface ConfigFile {
  path: string;
  role: string;
  exists: boolean;
}

export interface ConfigReport {
  root: string;
  files: ConfigFile[];
  findings: Finding[];
}

export interface Fs {
  exists(path: string): boolean;
  read(path: string): string | undefined;
  isDir(path: string): boolean;
}

export const realFs: Fs = {
  exists: (p) => existsSync(p),
  read: (p) => {
    try {
      return readFileSync(p, "utf8");
    } catch {
      return undefined;
    }
  },
  isDir: (p) => {
    try {
      return statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
};

/** Text outside `<!-- x:start -->…<!-- x:end -->` blocks, for the pointer test of rule R86. */
function outsideBlocks(text: string): string {
  return text.replace(/<!--\s*([\w-]+):start\s*-->[\s\S]*?<!--\s*\1:end\s*-->/g, "");
}

/** Whether a CLAUDE.md only points at AGENTS.md (`@AGENTS.md`), per ADR 0086 rule R86. */
export function isPointer(text: string, nested: boolean): boolean {
  const words = outsideBlocks(text).split(/\s+/);
  const targets = nested ? ["@../AGENTS.md"] : ["@AGENTS.md", "@./AGENTS.md"];
  return words.some((w) => targets.includes(w));
}

/** The agent instruction files that exist: AGENTS.md, and CLAUDE.md or .claude/CLAUDE.md. */
export function instructionFiles(root: string, fs: Fs = realFs): { agents: boolean; claude?: "CLAUDE.md" | ".claude/CLAUDE.md" } {
  const claude = fs.exists(join(root, "CLAUDE.md")) ? "CLAUDE.md" : fs.exists(join(root, ".claude/CLAUDE.md")) ? ".claude/CLAUDE.md" : undefined;
  return { agents: fs.exists(join(root, "AGENTS.md")), claude };
}

export function auditConfig(root: string, fs: Fs = realFs): ConfigReport {
  const at = (p: string) => join(root, p);
  const files: ConfigFile[] = [];
  const findings: Finding[] = [];
  const add = (path: string, role: string) => {
    const exists = fs.exists(at(path));
    files.push({ path, role, exists });
    return exists;
  };

  // Agent instruction files.
  const hasAgents = add("AGENTS.md", "Instructions Codex, Pi and most agents read");
  const claudePath = instructionFiles(root, fs).claude;
  add(claudePath ?? "CLAUDE.md", "Instructions Claude Code reads");
  const agentsText = hasAgents ? (fs.read(at("AGENTS.md")) ?? "") : "";
  const claudeText = claudePath ? (fs.read(at(claudePath)) ?? "") : "";
  const pointer = claudePath ? isPointer(claudeText, claudePath !== "CLAUDE.md") : false;

  if (!hasAgents && !claudePath) {
    findings.push({
      severity: "warn",
      subject: "AGENTS.md",
      message:
        "No AGENTS.md or CLAUDE.md: agents start with no instructions for this repository. lu tickets onboard alone would create only CLAUDE.md, which Codex and Pi do not read; /luuna-init creates AGENTS.md and a CLAUDE.md pointer first.",
      fix: `${NEW_INSTRUCTIONS} && lu tickets onboard`,
    });
  } else if (hasAgents && !claudePath) {
    findings.push({
      severity: "info",
      subject: "CLAUDE.md",
      message: "No CLAUDE.md. Claude Code reads CLAUDE.md, not AGENTS.md; a one-line CLAUDE.md containing @AGENTS.md makes it read the same instructions.",
      fix: "printf '@AGENTS.md\\n' > CLAUDE.md",
    });
  } else if (claudePath && !hasAgents) {
    findings.push({
      severity: "info",
      subject: "AGENTS.md",
      message: `Only ${claudePath} exists. Pi and Codex read AGENTS.md; move the instructions there and leave ${claudePath} as the line @AGENTS.md so every agent reads one file.`,
    });
  } else if (!pointer) {
    findings.push({
      severity: "info",
      subject: claudePath!,
      message: `${claudePath} and AGENTS.md both hold instructions. They can drift apart; making ${claudePath} the single line @AGENTS.md keeps one source.`,
    });
  } else {
    findings.push({ severity: "ok", subject: claudePath!, message: `${claudePath} points to AGENTS.md.` });
  }

  // The Luuna section (ADR 0086): in AGENTS.md when CLAUDE.md is a pointer, else in whichever exists.
  const sectionHome = pointer || !claudePath ? "AGENTS.md" : claudePath;
  const homeText = sectionHome === "AGENTS.md" ? agentsText : claudeText;
  if (hasAgents || claudePath) {
    if (homeText.includes(SECTION_START)) {
      findings.push({ severity: "ok", subject: sectionHome, message: `${sectionHome} has the Luuna section, so agents run lu prime at session start.` });
    } else if (OLD_MARKERS.some((m) => homeText.includes(m))) {
      findings.push({ severity: "warn", subject: sectionHome, message: `${sectionHome} has an old per-store Luuna section.`, fix: "lu tickets onboard" });
    } else {
      findings.push({
        severity: "warn",
        subject: sectionHome,
        message: `${sectionHome} has no Luuna section, so agents outside Pi are not told to run lu prime.`,
        fix: "lu tickets onboard",
      });
    }
    if (pointer && claudeText.includes(SECTION_START)) {
      findings.push({ severity: "info", subject: claudePath!, message: `${claudePath} is a pointer but still carries a Luuna section; agents read it twice.`, fix: "lu tickets onboard" });
    }
  }

  // Stores.
  const attributes = fs.read(at(".gitattributes")) ?? "";
  add(".gitattributes", "Union-merge lines that keep store records through Git merges");
  let anyStore = false;
  for (const store of STORES) {
    const config = `.luuna/${store.dir}/config.yaml`;
    add(config, `${store.what} (lu ${store.group}) settings`);
    const state = storeState(root, store.dir, fs);
    if (state === "missing") {
      findings.push({ severity: "info", subject: `.luuna/${store.dir}`, message: `No ${store.what} store.`, fix: storeFix(store.dir, store.group, state) });
      continue;
    }
    if (state === "partial") {
      findings.push({
        severity: "warn",
        subject: `.luuna/${store.dir}`,
        message:
          `.luuna/${store.dir}/ exists without config.yaml, so the ${store.what} store is half-created and lu cannot use it.` +
          (store.dir === "beacon" ? " lu prompts init refuses an existing folder; move it aside, then compare the old folder with the new store." : ""),
        fix: storeFix(store.dir, store.group, state),
      });
      continue;
    }
    anyStore = true;
    const missing = missingMergeLines(attributes, store.dir);
    if (missing.length) {
      findings.push({
        severity: "warn",
        subject: ".gitattributes",
        message: `Missing ${missing.join(", ")}: parallel branches can lose ${store.what} records when merged.`,
        fix: mergeFix(store.dir, missing),
      });
    }
  }
  if (anyStore && !findings.some((f) => f.subject === ".gitattributes")) {
    findings.push({ severity: "ok", subject: ".gitattributes", message: "Every store's records merge with union." });
  }

  // Agent hooks. Optional: AGENTS.md already tells agents to run lu prime; a hook makes it
  // automatic and adds the store guards. Reported when the agent's folder exists or a hook does.
  add(".claude/settings.json", "Claude Code project settings: hooks that run lu prime and guard the stores");
  const claude = claudeHooks(root, fs);
  if (claude.invalid) {
    findings.push({
      severity: "warn",
      subject: ".claude/settings.json",
      message: ".claude/settings.json is not a JSON object, so Claude Code cannot read its settings or hooks.",
    });
  } else if (anyStore && claude.expected.length && (fs.isDir(at(".claude")) || claude.missing.length < claude.expected.length)) {
    if (!claude.missing.length) {
      findings.push({ severity: "ok", subject: ".claude/settings.json", message: "Claude Code hooks load the Luuna context at session start and guard the stores." });
    } else {
      findings.push({
        severity: "info",
        subject: ".claude/settings.json",
        message: `Claude Code has no hook that ${claude.missing.map((h) => `${h.what} (${h.command})`).join("; ")}. Optional: AGENTS.md still tells it to run lu prime.`,
        fix: claude.fixes.join(" && "),
      });
    }
  }

  add(".codex/config.toml", "Codex project settings: the hook that runs lu prime at session start");
  if (codexHook(root, fs)) {
    findings.push({ severity: "ok", subject: ".codex/config.toml", message: "Codex runs lu prime when a session starts." });
  } else if (anyStore && fs.isDir(at(".codex"))) {
    findings.push({
      severity: "info",
      subject: ".codex/config.toml",
      message: "Codex has no session-start hook for lu prime. Optional: AGENTS.md still tells it to run lu prime.",
      fix: CODEX_SETUP,
    });
  }

  add(".luuna/tui.json", "Workbench settings for this project (keys, theme, layout); overrides the user's tui.json");
  add(".pi", "Pi's project folder (settings, extensions, prompts) - loaded only after you trust the project");
  for (const source of piSources(root, fs)) {
    if (isLocalSource(source)) {
      findings.push({
        severity: "info",
        subject: ".pi/settings.json",
        message: `Pi loads this extension for the project from the local path ${source}, which exists only on this machine. Use the portable git source, or a global install (pi install ${PI_PACKAGE}).`,
        fix: `pi remove -l ${source} && pi install -l ${PI_PACKAGE}`,
      });
    } else {
      findings.push({ severity: "ok", subject: ".pi/settings.json", message: `Pi loads this extension for the project from ${source} once the project is trusted.` });
    }
  }

  return { root, files, findings };
}

const MARK: Record<Severity, string> = { ok: "ok  ", info: "note", warn: "fix " };

export function formatReport(report: ConfigReport): string {
  const lines = [`Luuna configuration in ${report.root}`, "", "Files:"];
  for (const f of report.files) lines.push(`  ${f.exists ? "✓" : "·"} ${f.path.padEnd(30)} ${f.role}`);
  lines.push("", "Findings:");
  for (const f of report.findings) {
    lines.push(`  [${MARK[f.severity]}] ${f.message}${f.fix ? `\n         fix: ${f.fix}` : ""}`);
  }
  return lines.join("\n");
}

/** Files `lu_config read` may show: the instruction files and anything Luuna-owned that is text. */
export function readable(root: string, path: string): string | undefined {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!rel || rel.startsWith("..") || rel.includes(`${sep}..`)) return undefined;
  const norm = rel.split(sep).join("/");
  const allowed =
    ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", ".gitattributes", ".luuna/tui.json", ".pi/settings.json"].includes(norm) ||
    /^\.luuna\/(missions|atlas|beacon|roots)\/config\.yaml$/.test(norm);
  return allowed ? full : undefined;
}
