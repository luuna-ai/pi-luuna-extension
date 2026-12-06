/**
 * Runtime mode or local mode (docs/runtime-mode.md).
 *
 * - resolveMode: which mode a session uses, from the `mode` setting and `lu health`.
 * - isAllowed: whether a lu command may run in that mode (runtime allowlist or local verb probe).
 * - preflight: warnings about things that make runtime work fail later (stale build, no passing
 *   baseline, off the default branch, uncommitted store files, four active runs). The checks are
 *   pure (preflightWarnings); gatherFacts reads git, the filesystem and the runtime.
 */
import { execFile } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { runtimeRule, type RuntimeClient, type RuntimeHealth } from "./runtime-client.ts";
import { isExecutingState } from "./run-states.ts";

export type Mode = "runtime" | "local";
export type ModeSetting = "auto" | Mode;

/** The runtime refuses a fifth active run on a project. */
export const MAX_ACTIVE_RUNS = 4;

export function resolveMode(setting: ModeSetting, health: RuntimeHealth | { error: string } | undefined): { mode: Mode; reason: string } {
  const ok = health !== undefined && !("error" in health) && health.status === "ok";
  const why = health === undefined ? "the runtime was not checked" : "error" in health ? health.error : `runtime status ${health.status}`;
  if (setting === "local") return { mode: "local", reason: "mode is set to local" };
  if (setting === "runtime") {
    return ok ? { mode: "runtime", reason: "mode is set to runtime" } : { mode: "local", reason: `mode is set to runtime but the runtime is unavailable (${why}); using local` };
  }
  return ok ? { mode: "runtime", reason: "the runtime answered lu health" } : { mode: "local", reason: `runtime unavailable (${why})` };
}

export type Allowed = { ok: true; via: "runtime" | "local"; confirm?: boolean } | { ok: false; reason: string };

/**
 * Whether `lu <args>` may run. In runtime mode an allowlisted, not forbidden runtime verb is
 * allowed (`confirm` set when a person must confirm it); everything else falls back to the local
 * probe, as in local mode.
 */
export async function isAllowed(mode: Mode, args: readonly string[], isLocal: (args: string[]) => Promise<boolean>): Promise<Allowed> {
  const words = [...args];
  if (words.length === 0) return { ok: false, reason: "`lu` with no arguments is not available to the agent." };
  if (mode === "runtime") {
    const rule = runtimeRule(words);
    if (rule?.forbidden) return { ok: false, reason: `\`lu ${words.slice(0, 2).join(" ")}\` is forbidden: ${rule.forbidden}` };
    if (rule) return rule.human === "confirm" ? { ok: true, via: "runtime", confirm: true } : { ok: true, via: "runtime" };
  }
  if (await isLocal(words)) return { ok: true, via: "local" };
  return {
    ok: false,
    reason: mode === "runtime"
      ? `\`lu ${words.slice(0, 2).join(" ")}\` is not on the runtime allowlist.`
      : `\`lu ${words.slice(0, 2).join(" ")}\` needs the Luuna runtime, which is not in use in this session.`,
  };
}

export interface PreflightFacts {
  /** mtime (ms) of the launcher's runtime binary, when found. */
  launcherBuiltAt?: number;
  launcherPath?: string;
  /** HEAD commit time (ms). */
  headCommitAt?: number;
  buildHash?: string;
  /** Latest baseline of this project, when any. */
  baseline?: { state: string; commit?: string } | null;
  /** The current base commit (HEAD). */
  head?: string;
  branch?: string;
  defaultBranch?: string;
  /** Uncommitted files under .luuna/. */
  dirtyStoreFiles?: number;
  activeRuns?: number;
}

/** Pure: the warnings for these facts. */
export function preflightWarnings(f: PreflightFacts): string[] {
  const out: string[] = [];
  if (f.launcherBuiltAt !== undefined && f.headCommitAt !== undefined && f.launcherBuiltAt < f.headCommitAt) {
    out.push(
      `Stale build: the runtime binary (${f.launcherPath ?? "launcher build"}${f.buildHash ? `, build ${f.buildHash.slice(0, 8)}` : ""}) is older than HEAD. ` +
        "Rebuild and restart: python3 ~/.config/luuna/launch.py build && just lu-restart.",
    );
  }
  if (f.baseline === null) out.push("No baseline for this project: nothing can be implemented until one passes. Start one with `lu baseline <project>`.");
  else if (f.baseline) {
    const passed = /^(pass|passed|passing|succeeded|success|ok)$/i.test(f.baseline.state);
    const atBase = !f.head || !f.baseline.commit || f.head.startsWith(f.baseline.commit) || f.baseline.commit.startsWith(f.head);
    if (!passed) out.push(`Latest baseline is ${f.baseline.state}${f.baseline.commit ? ` at ${f.baseline.commit.slice(0, 8)}` : ""}: no passing baseline. Start one with \`lu baseline <project>\`, and do not edit the checkout while it runs.`);
    else if (!atBase) out.push(`The passing baseline is at ${f.baseline.commit!.slice(0, 8)}, not at the current base ${f.head!.slice(0, 8)}: start a new one with \`lu baseline <project>\`.`);
  }
  const offDefault = f.branch !== undefined && f.defaultBranch !== undefined && f.branch !== f.defaultBranch;
  if (offDefault) out.push(`Checkout is on ${f.branch}, not ${f.defaultBranch}: the runtime refuses to create plans off the default branch.`);
  if (offDefault && (f.dirtyStoreFiles ?? 0) > 0) {
    out.push(`${f.dirtyStoreFiles} uncommitted .luuna store file(s) on ${f.branch}: tickets filed here disappear on a branch switch. Commit them (/luuna-sync) first.`);
  }
  if (f.activeRuns !== undefined && f.activeRuns >= MAX_ACTIVE_RUNS) {
    out.push(`${f.activeRuns} runs executing: the runtime is probably at its limit (about ${MAX_ACTIVE_RUNS} executing runs); a new run may be refused until one finishes. Runs waiting on a plan, approval or review do not count.`);
  } else if (f.activeRuns) out.push(`${f.activeRuns} run(s) executing (limit about ${MAX_ACTIVE_RUNS}).`);
  return out;
}


/** Pure: how many runs in `lu run list --json` output are executing (live worker), for `project` when given. */
export function countActiveRuns(json: unknown, project?: string): number | undefined {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.runs) ? json.runs : undefined;
  if (!list) return undefined;
  return list.filter((r) => {
    if (!isObj(r)) return false;
    const p = r.project_id ?? r.project;
    if (project && typeof p === "string" && p && p !== project) return false;
    const s = r.status ?? r.state ?? r.phase;
    return typeof s === "string" && isExecutingState(s);
  }).length;
}

/** Pure: the latest baseline in `lu baselines <project> --json` output, null when there is none. */
export function latestBaseline(json: unknown): { state: string; commit?: string } | null | undefined {
  const list = Array.isArray(json) ? json : isObj(json) && Array.isArray(json.baselines) ? json.baselines : undefined;
  if (!list) return undefined;
  if (list.length === 0) return null;
  const at = (b: unknown) => (isObj(b) ? String(b.recorded_at ?? b.finished_at ?? b.created_at ?? b.started_at ?? b.at ?? "") : "");
  const latest = [...list].sort((a, b) => at(b).localeCompare(at(a)))[0];
  if (!isObj(latest)) return undefined;
  const state = latest.state ?? latest.status ?? latest.outcome;
  const commit = latest.commit ?? latest.base ?? latest.base_commit ?? latest.head;
  return { state: typeof state === "string" ? state : "unknown", commit: typeof commit === "string" ? commit : undefined };
}

/** The launcher's runtime binary: <target_dir from ~/.config/luuna/runtime.json>/debug/luuna-runtime. */
export function launcherBinary(home = homedir()): string | undefined {
  try {
    const cfg = JSON.parse(readFileSync(join(home, ".config", "luuna", "runtime.json"), "utf8"));
    const dir = isObj(cfg) && typeof cfg.target_dir === "string" ? cfg.target_dir : undefined;
    return dir ? join(dir.replace(/^~(?=\/|$)/, home), "debug", "luuna-runtime") : undefined;
  } catch {
    return undefined;
  }
}

function git(cwd: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 5000 }, (err, stdout) => resolve(err ? undefined : stdout.trim()));
  });
}

/** Reads the facts for preflightWarnings. Every step is best effort: a missing fact is skipped. */
export async function gatherFacts(client: RuntimeClient, root: string, opts: { health?: RuntimeHealth; home?: string; project?: string } = {}): Promise<PreflightFacts> {
  const f: PreflightFacts = { buildHash: opts.health?.build_identity };
  const bin = launcherBinary(opts.home);
  if (bin) {
    try {
      f.launcherBuiltAt = statSync(bin).mtimeMs;
      f.launcherPath = bin;
    } catch {}
  }
  const [time, head, branch, originHead, status, baselines, runs] = await Promise.all([
    git(root, ["log", "-1", "--format=%ct", "HEAD"]),
    git(root, ["rev-parse", "HEAD"]),
    git(root, ["branch", "--show-current"]),
    git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
    git(root, ["status", "--porcelain", "--", ".luuna"]),
    client.run(["baselines", opts.project ?? basename(root), "--json"]).catch(() => undefined),
    client.run(["run", "list", "--json"]).catch(() => undefined),
  ]);
  if (time && /^\d+$/.test(time)) f.headCommitAt = Number(time) * 1000;
  f.head = head || undefined;
  f.branch = branch || undefined;
  f.defaultBranch = originHead ? originHead.replace(/^origin\//, "") : branch ? await defaultBranch(root) : undefined;
  if (status !== undefined) f.dirtyStoreFiles = status ? status.split("\n").length : 0;
  if (baselines?.ok) f.baseline = latestBaseline(baselines.json);
  if (runs?.ok) f.activeRuns = countActiveRuns(runs.json, opts.project);
  return f;
}

async function defaultBranch(root: string): Promise<string | undefined> {
  for (const b of ["main", "master"]) if ((await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`])) !== undefined) return b;
  return undefined;
}

export async function preflight(client: RuntimeClient, root: string, opts: { health?: RuntimeHealth; home?: string; project?: string } = {}): Promise<string[]> {
  return preflightWarnings(await gatherFacts(client, root, opts));
}

function isObj(v: unknown): v is Record<string, any> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
