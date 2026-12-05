/**
 * Luuna's configuration surface in one repository, read without running anything: the agent
 * instruction files (AGENTS.md, CLAUDE.md), each store's config.yaml, the union-merge lines in
 * .gitattributes, the workbench's project settings (.luuna/tui.json) and Pi's project folder.
 *
 * `auditConfig` turns that into findings a person can act on, each naming the lu command that
 * fixes it. The rules mirror the luuna repository's ADR 0086 (one Luuna section, rule R86 for which
 * file gets it) and ADR 0092 (stores survive union merges). Nothing here writes.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

export const STORES = [
  { dir: "missions", group: "tickets", what: "tickets" },
  { dir: "atlas", group: "memory", what: "project expertise" },
  { dir: "beacon", group: "prompts", what: "versioned prompts" },
  { dir: "roots", group: "intent", what: "the owner's intent" },
] as const;

/** Union-merge lines `lu <group> init` writes (ADR 0092), by store. */
export const UNION_LINES: Record<string, string[]> = {
  missions: [".luuna/missions/issues.jsonl merge=union"],
  atlas: [".luuna/atlas/expertise/*.jsonl merge=union"],
  beacon: [".luuna/beacon/prompts.jsonl merge=union"],
  roots: [".luuna/roots/*.jsonl merge=union"],
};

export const SECTION_START = "<!-- luuna:start -->";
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
  const claudePath = fs.exists(at("CLAUDE.md")) ? "CLAUDE.md" : fs.exists(at(".claude/CLAUDE.md")) ? ".claude/CLAUDE.md" : undefined;
  add(claudePath ?? "CLAUDE.md", "Instructions Claude Code reads");
  const agentsText = hasAgents ? (fs.read(at("AGENTS.md")) ?? "") : "";
  const claudeText = claudePath ? (fs.read(at(claudePath)) ?? "") : "";
  const pointer = claudePath ? isPointer(claudeText, claudePath !== "CLAUDE.md") : false;

  if (!hasAgents && !claudePath) {
    findings.push({
      severity: "warn",
      subject: "AGENTS.md",
      message: "No AGENTS.md or CLAUDE.md: agents start with no instructions for this repository.",
      fix: "lu tickets onboard",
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
    const present = add(config, `${store.what} (lu ${store.group}) settings`);
    if (!present) {
      findings.push({ severity: "info", subject: `.luuna/${store.dir}`, message: `No ${store.what} store.`, fix: `lu ${store.group} init` });
      continue;
    }
    anyStore = true;
    const missing = UNION_LINES[store.dir]!.filter((line) => !attributes.includes(line));
    if (missing.length) {
      findings.push({
        severity: "warn",
        subject: ".gitattributes",
        message: `Missing ${missing.join(", ")}: parallel branches can lose ${store.what} records when merged.`,
        fix: `lu ${store.group} init`,
      });
    }
  }
  if (anyStore && !findings.some((f) => f.subject === ".gitattributes")) {
    findings.push({ severity: "ok", subject: ".gitattributes", message: "Every store's records merge with union." });
  }

  add(".luuna/tui.json", "Workbench settings for this project (keys, theme, layout); overrides the user's tui.json");
  add(".pi", "Pi's project folder (settings, extensions, prompts) - loaded only after you trust the project");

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
