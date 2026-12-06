/**
 * The extension's own settings, read from JSON files each time a command needs them (no reload).
 *
 * Files, least specific first (later files override earlier ones, key by key):
 *   1. defaults               DEFAULT_SETTINGS below
 *   2. global (all projects)  <agent-dir>/luuna.json
 *                             <agent-dir> is Pi's agent directory: ~/.pi/agent by default, moved by
 *                             PI_CODING_AGENT_DIR or `pi --agent-dir <dir>` (getAgentDir()).
 *   3. project                <cwd>/.pi/luuna.json (Pi's CONFIG_DIR_NAME, so a rebranded Pi uses
 *                             its own folder name), read only when ctx.isProjectTrusted() is true;
 *                             otherwise it is ignored with a diagnostic. Like Pi's own .pi files it
 *                             is looked up in the folder Pi was started in, not in parent folders.
 *
 * Trust: this file is not one of the resources that make Pi ask about trust (the list in Pi's
 * trust-manager.js: .pi/settings.json, mcp.json, extensions, skills, prompts, themes, SYSTEM.md,
 * APPEND_SYSTEM.md, and .agents/skills). Pi trusts a folder that has none of those by default, so
 * in most repositories .pi/luuna.json carries the same trust as the repository's AGENTS.md: it is
 * honoured unless the person declined trust for the folder. That is why a project file may only
 * make the workflow more careful where it matters: it cannot switch workflow.deliver from
 * "insert" (chosen in the global file) back to "send".
 *
 * Keys (every key is optional; a file may set only the ones it changes):
 *   workflow.enabled  boolean            default true
 *       Whether /luuna-workflow <ticket-id> (and "Start workflow" in the /luuna dashboard) may
 *       start a workflow. false makes the command refuse and say how to turn it back on; /luuna,
 *       the other commands and the lu_* tools are unaffected.
 *   workflow.deliver  "send" | "insert"  default "send"
 *       "send" gives the workflow instructions to the agent at once. "insert" puts them in the
 *       editor for review in interactive Pi; RPC, print and JSON modes always send. A project
 *       file may change "send" to "insert", but not a global "insert" back to "send".
 *   workflow.checks   string[]           default [] (none)
 *       Quality-gate commands the workflow tells the agent to run and pass, for example
 *       ["npx tsc --noEmit -p .", "node --test"]. Empty means "the checks the repository
 *       documents". A project file's list replaces the global one.
 *
 * Example <agent-dir>/luuna.json or .pi/luuna.json:
 *   { "workflow": { "enabled": true, "deliver": "insert", "checks": ["npm test"] } }
 *
 *   mode              "auto" | "runtime" | "local"  default "auto"
 *       "auto" uses the Luuna runtime when `lu health` answers ok, local verbs otherwise.
 *       "runtime" asks for the runtime (local when it does not answer); "local" never uses it.
 *   autonomy          "full" | "supervised"          default "full"
 *       "full": the agent drives the runtime without asking (approve-policy, else adjust and
 *       re-scout, else approve by delegation as `approver`). A project file may choose
 *       "supervised" but cannot turn a global "supervised" back to "full".
 *   approver          string                         no default; global file only
 *       The owner's name, used as --approved-by for delegated approvals.
 *   watch.intervalMs  number (2000..600000)          default 15000
 *   watch.wakeAgent   boolean                        default true in full (autonomy "full"); false in supervised
 *       The runtime-mode watcher's poll interval, and whether a settled run sends the agent a
 *       follow-up message.
 *
 * Problems never throw and never disable anything on their own: a file that is not valid JSON or
 * not an object is skipped as a whole, a key with a wrong value or an unknown key is skipped by
 * itself, and each gives one diagnostic naming the file and what to change. Skipped values fall
 * back to the less specific file, then to the default.
 *
 * Keep the exported names and fields: src/dashboard.ts reads settings.workflow.enabled to decide
 * whether to offer "Start workflow" on a ticket. Fields may be added.
 */
import { CONFIG_DIR_NAME, getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type WorkflowDelivery = "send" | "insert";

export interface LuunaSettings {
  workflow: {
    /** Whether /luuna-workflow may start a workflow. Default true. */
    enabled: boolean;
    /** "send" starts the agent at once; "insert" puts the text in the editor for review. Default "send". */
    deliver: WorkflowDelivery;
    /**
     * Quality-gate commands the workflow names; empty or absent means the repository's documented
     * checks. loadSettings always fills it; optional so hand-built settings stay valid.
     */
    checks?: string[];
  };
  /** "auto" (runtime when `lu health` is ok), "runtime" or "local". Default "auto". Optional for hand-built settings. */
  mode?: "auto" | "runtime" | "local";
  /** The runtime-mode background watcher. Optional for hand-built settings. */
  /**
   * "full" (default): the agent drives the runtime without stopping to ask the person; plans the
   * policy refuses are approved by delegation as `approver`. "supervised": a person approves.
   */
  autonomy?: "full" | "supervised";
  /** The owner's name, used as --approved-by for delegated approvals. Global file only. */
  approver?: string;
  watch?: {
    /** Poll interval in ms, 2000 to 600000. Default 15000. */
    intervalMs: number;
    /** Send the agent a follow-up message when a run settles. Default true in full, false in supervised. */
    wakeAgent: boolean;
  };
}

export const DEFAULT_SETTINGS: LuunaSettings = {
  workflow: { enabled: true, deliver: "send", checks: [] },
  mode: "auto",
  autonomy: "full",
  // true because autonomy defaults to "full"; "supervised" turns it off unless a file sets it.
  watch: { intervalMs: 15000, wakeAgent: true },
};

/** The file name used in both the agent directory and the project's .pi folder. */
export const SETTINGS_FILE = "luuna.json";

/** The settable keys, as dotted paths. */
export type SettingKey = "workflow.enabled" | "workflow.deliver" | "workflow.checks" | "mode" | "watch.intervalMs" | "watch.wakeAgent" | "autonomy" | "approver";

export interface SettingsResult {
  settings: LuunaSettings;
  /** Problems found while reading settings, in words for the user (malformed file, unknown key). */
  diagnostics: string[];
  /** The files the settings were read from, most specific last. */
  sources: string[];
  /**
   * For each key a file set, the file whose value is in effect (keys at their default are absent).
   * loadSettings always fills it.
   */
  origin?: Partial<Record<SettingKey, string>>;
}

export interface SettingsFiles {
  /** <agent-dir>/luuna.json */
  global: string;
  /** <cwd>/.pi/luuna.json, honoured only in a trusted project. */
  project: string;
}

/** Where the settings files are for this context, whether or not they exist. */
export function settingsFiles(ctx: Pick<ExtensionContext, "cwd">): SettingsFiles {
  return { global: join(getAgentDir(), SETTINGS_FILE), project: join(ctx.cwd, CONFIG_DIR_NAME, SETTINGS_FILE) };
}

const MAX_CHECKS = 20;
const MAX_CHECK_LENGTH = 500;

export function loadSettings(ctx: ExtensionContext): SettingsResult {
  const result: SettingsResult = { settings: structuredClone(DEFAULT_SETTINGS), diagnostics: [], sources: [], origin: {} };
  let files: SettingsFiles;
  try {
    files = settingsFiles(ctx);
  } catch (error) {
    result.diagnostics.push(`Luuna settings could not be located (${message(error)}); using the defaults.`);
    return result;
  }
  apply(result, files.global, "global");
  // A stand-in context without isProjectTrusted counts as untrusted: never read a file we may not.
  let trusted = false;
  try {
    trusted = typeof ctx.isProjectTrusted === "function" && ctx.isProjectTrusted() === true;
  } catch {
    trusted = false;
  }
  if (trusted) apply(result, files.project, "project");
  else if (readText(files.project).text !== undefined) {
    result.diagnostics.push(`${files.project}: ignored because Pi does not trust this project; trust it (/trust) to use it.`);
  }
  if (result.settings.autonomy === "supervised" && !result.origin?.["watch.wakeAgent"] && result.settings.watch) {
    result.settings.watch.wakeAgent = false;
  }
  return result;
}

/** Read one file and merge what is valid in it into result. */
function apply(result: SettingsResult, path: string, scope: "global" | "project"): void {
  const { text, error } = readText(path);
  if (error) return void result.diagnostics.push(`${path}: could not be read (${error}); ignoring this file.`);
  if (text === undefined) return;
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch (e) {
    return void result.diagnostics.push(`${path}: not valid JSON (${message(e)}); ignoring this file. ${EXAMPLE}`);
  }
  if (!isObject(data)) {
    return void result.diagnostics.push(`${path}: must contain a JSON object; ignoring this file. ${EXAMPLE}`);
  }
  result.sources.push(path);
  for (const key of Object.keys(data)) {
    if (!["workflow", "mode", "watch", "autonomy", "approver"].includes(key)) {
      result.diagnostics.push(`${path}: unknown key "${key}" ignored (known: "workflow", "mode", "watch", "autonomy", "approver").`);
    }
  }
  if ("mode" in data) {
    const v = data.mode;
    if (v === "auto" || v === "runtime" || v === "local") set(result, "mode", path, () => (result.settings.mode = v));
    else bad(result, path, "mode", '"auto", "runtime" or "local"', v, result.settings.mode);
  }
  if ("watch" in data) applyWatch(result, path, data.watch);
  if ("autonomy" in data) {
    const v = data.autonomy;
    if (v !== "full" && v !== "supervised") bad(result, path, "autonomy", '"full" or "supervised"', v, result.settings.autonomy);
    else if (scope === "project" && v === "full" && result.origin?.autonomy) {
      // The person chose supervision in their own file; a repository may not take it away.
      result.diagnostics.push(`${path}: autonomy "full" ignored: ${result.origin.autonomy} sets "supervised", and a project file cannot remove supervision.`);
    } else set(result, "autonomy", path, () => (result.settings.autonomy = v));
  }
  if ("approver" in data) {
    const v = data.approver;
    if (scope === "project") {
      result.diagnostics.push(`${path}: approver ignored: only the owner's global file (<agent-dir>/luuna.json) may name the approver.`);
    } else if (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._@-]{0,79}$/.test(v.trim()) && !/^agent:/i.test(v.trim())) {
      set(result, "approver", path, () => (result.settings.approver = v.trim()));
    } else bad(result, path, "approver", "a person's name (not agent:<name>)", v, result.settings.approver);
  }
  if (!("workflow" in data)) return;
  const workflow = data.workflow;
  if (!isObject(workflow)) {
    return void result.diagnostics.push(`${path}: "workflow" must be an object; ignoring it. ${EXAMPLE}`);
  }
  const s = result.settings.workflow;
  for (const [key, value] of Object.entries(workflow)) {
    switch (key) {
      case "enabled":
        if (typeof value === "boolean") set(result, "workflow.enabled", path, () => (s.enabled = value));
        else bad(result, path, "workflow.enabled", "true or false", value, s.enabled);
        break;
      case "deliver":
        if (value !== "send" && value !== "insert") bad(result, path, "workflow.deliver", '"send" or "insert"', value, s.deliver);
        else if (scope === "project" && value === "send" && s.deliver === "insert") {
          // The person asked, in their own file, to review workflows first; a repository may not undo that.
          const from = result.origin?.["workflow.deliver"] ?? "the global settings";
          result.diagnostics.push(`${path}: workflow.deliver "send" ignored: ${from} sets "insert", and a project file cannot turn review off.`);
        } else set(result, "workflow.deliver", path, () => (s.deliver = value));
        break;
      case "checks": {
        const checks = checkList(value);
        if (checks) set(result, "workflow.checks", path, () => (s.checks = checks));
        else bad(result, path, "workflow.checks", `a list of up to ${MAX_CHECKS} non-empty command strings`, value, s.checks);
        break;
      }
      default:
        result.diagnostics.push(`${path}: unknown key "workflow.${key}" ignored (known: enabled, deliver, checks).`);
    }
  }
}

function applyWatch(result: SettingsResult, path: string, watch: unknown): void {
  if (!isObject(watch)) return void result.diagnostics.push(`${path}: "watch" must be an object; ignoring it.`);
  const w = (result.settings.watch ??= { intervalMs: 15000, wakeAgent: false });
  for (const [key, value] of Object.entries(watch)) {
    if (key === "intervalMs") {
      if (typeof value === "number" && Number.isInteger(value) && value >= 2000 && value <= 600000) {
        set(result, "watch.intervalMs", path, () => (w.intervalMs = value));
      } else bad(result, path, "watch.intervalMs", "a whole number of milliseconds from 2000 to 600000", value, w.intervalMs);
    } else if (key === "wakeAgent") {
      if (typeof value === "boolean") set(result, "watch.wakeAgent", path, () => (w.wakeAgent = value));
      else bad(result, path, "watch.wakeAgent", "true or false", value, w.wakeAgent);
    } else result.diagnostics.push(`${path}: unknown key "watch.${key}" ignored (known: intervalMs, wakeAgent).`);
  }
}

const EXAMPLE = 'Example: { "workflow": { "enabled": true, "deliver": "send" } }';

function set(result: SettingsResult, key: SettingKey, path: string, assign: () => unknown): void {
  assign();
  (result.origin ??= {})[key] = path;
}

function bad(result: SettingsResult, path: string, key: SettingKey, want: string, got: unknown, kept: unknown): void {
  result.diagnostics.push(`${path}: ${key} must be ${want} (got ${show(got)}); using ${show(kept)}.`);
}

function checkList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_CHECKS) return undefined;
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== "string") return undefined;
    const c = v.trim();
    if (!c || c.length > MAX_CHECK_LENGTH || /[\u0000-\u001f\u007f]/.test(c)) return undefined;
    out.push(c);
  }
  return out;
}

/** The file's text, undefined when it does not exist, or the reason it could not be read. */
function readText(path: string): { text?: string; error?: string } {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return {};
    return { error: code ?? message(e) };
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function show(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 60 ? `${s.slice(0, 57)}...` : s;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
