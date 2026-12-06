/**
 * Runtime mode has one model tool, lu_runtime (docs/runtime-mode.md, part B):
 *  - lu_runtime {args}: one allowlisted verb; a verb-specific summary for the model (src/runtime-summaries.ts; the model never sees details), full JSON in details.
 *  - lu_runtime {args:["run","follow",id]}: streams a run as a phase checklist; Esc stops following, not the run.
 *  - lu_runtime {dogfood:{title,run?,output}}: files a pain-point ticket (bug, dogfood) in the local store.
 * Gates: forbidden verbs are refused, `human: "confirm"` verbs need a person in the UI, and the
 * approval hash and approver of `plan approve` come from the confirmed plan, never from the model.
 */
import { Frame, Lines } from "./render.ts";
import { callLine, resultCard } from "./runtime-render.ts";
import { aliasOf, type KnownIds, usageProblem } from "./runtime-usage.ts";
import type { Owner, Sentinel } from "./sentinel.ts";
import { runKindProblem, withDefaults } from "./runtime-defaults.ts";
import { hasVerbSummary, scalarLines, verbSummary } from "./runtime-summaries.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead, truncateTail } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { resolveLu, runLu } from "./lu.ts";
import { workspace } from "./workspace.ts";
import { parseRuntimeArgs, type RunEvent, type RuntimeClient, runtimeRule, verbWords } from "./runtime-client.ts";

export interface RuntimeToolDeps {
  client: () => RuntimeClient | undefined;
  /** The autonomy gate (src/autonomy.ts), asked before every non-read-only verb; a refusal is returned as an error. */
  /** Ids of the most relevant recent run (the watcher's), so a retry suggestion is never short of one. */
  recent?: () => KnownIds;
  /** The sentinel (src/sentinel.ts): the dogfood action files through it (routing, dedupe, rate cap). */
  sentinel?: () => Pick<Sentinel, "file"> | undefined;
  gate?: (args: string[], ctx: ExtensionContext) => Promise<{ ok: true } | { refuse: true; reason: string }>;
  /** The session's agent:<name> identity. */
  agentName: () => string;
  /** The configured approver's name, if any; otherwise the person is asked. */
  humanName?: () => string | undefined;
  /** "full" (default): confirm verbs run without a dialog; plan approve uses the standing policy, else the
   * configured approver. "supervised": a person confirms each one in the UI. */
  autonomy?: () => "full" | "supervised";
  /** The local lu binary for dogfood tickets (defaults to resolveLu()). */
  localLu?: () => string | undefined;
  /** Called after a plan is approved by delegation, with the marker text (the watcher puts it on the run's card). */
  onDelegated?: (plan: string, note: string) => void;
  /** Why there is no runtime client, with the next step (e.g. the runtime is down). */
  downReason?: () => string | undefined;
}

/** Timeouts for verbs that start long work: the 120 s default would kill them while they still answer. */
const START_TIMEOUT_MS = 600_000;
const LONG_VERBS = new Set(["scout", "baseline"]);

type Result = { content: { type: "text"; text: string }[]; details: Record<string, unknown>; isError?: boolean };

const text = (t: string, details: Record<string, unknown> = {}, isError = false): Result => ({
  content: [{ type: "text", text: bound(t) }],
  details,
  ...(isError ? { isError: true } : {}),
});

/** Cap at 50 KB / 2000 lines and say what was cut. */
export function bound(s: string, tail = false): string {
  const t = (tail ? truncateTail : truncateHead)(s, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (!t.truncated) return t.content;
  return `${t.content}\n[Output truncated: ${t.outputLines} of ${t.totalLines} lines (${formatSize(t.outputBytes)} of ${formatSize(
    t.totalBytes,
  )}). The full JSON is in the tool result details; narrow the query (e.g. --limit) to see the rest.]`;
}

// ---------- JSON helpers ----------

function obj(v: unknown): Record<string, any> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {};
}

/** First value among keys, searching nested objects breadth-first. */
function find(v: unknown, keys: string[], depth = 3): unknown {
  let level: unknown[] = [v];
  for (let d = 0; d <= depth && level.length; d++) {
    const next: unknown[] = [];
    for (const x of level) {
      const o = obj(x);
      for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
      for (const val of Object.values(o)) if (val && typeof val === "object") next.push(val);
    }
    level = next;
  }
  return undefined;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" || typeof v === "number" ? String(v) : undefined;
}

function list(v: unknown): string {
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(", ");
  if (v && typeof v === "object") return Object.entries(v).map(([k, x]) => `${k}=${typeof x === "object" ? JSON.stringify(x) : x}`).join(", ");
  return str(v) ?? "(none)";
}

/** A short, model-facing summary of a runtime JSON answer. */
export function summarize(args: string[], json: unknown): string {
  if (hasVerbSummary(args)) return verbSummary(args, json);
  const verb = verbWords(args).join(" ");
  if (Array.isArray(json) || Array.isArray(find(json, ["runs", "tickets", "plans", "items", "projects"], 0))) {
    const arr = (Array.isArray(json) ? json : find(json, ["runs", "tickets", "plans", "items", "projects"], 0)) as unknown[];
    const rows = arr.slice(0, 20).map((x) => {
      const o = obj(x);
      const id = str(find(o, ["id", "run_id", "ticket_id", "plan_id"], 0)) ?? "?";
      const st = str(find(o, ["state", "status", "phase"], 0));
      const title = str(find(o, ["title", "name"], 0));
      return `- ${id}${st ? ` [${st}]` : ""}${title ? ` ${title}` : ""}`;
    });
    return `lu ${verb}: ${arr.length} item(s)\n${rows.join("\n")}${arr.length > 20 ? `\n… ${arr.length - 20} more` : ""}\nmore: lu ${args.join(" ")}`;
  }
  const parts: string[] = [];
  const fields: [string, string[]][] = [
    ["id", ["id", "run_id", "plan_id", "ticket_id", "scouting_id", "baseline_id"]],
    ["state", ["state", "status", "phase", "outcome"]],
    ["plan", ["plan_id"]],
    ["ticket", ["ticket_id"]],
    ["run", ["run_id"]],
    ["hash", ["plan_hash", "content_hash", "hash"]],
    ["pr", ["pr_url", "pull_request_url", "html_url", "url"]],
    ["build", ["build_identity"]],
  ];
  const seen = new Set<string>();
  for (const [label, keys] of fields) {
    const v = str(find(json, keys, 1));
    if (v && !seen.has(v)) {
      seen.add(v);
      parts.push(`${label}: ${v}`);
    }
  }
  const next = str(find(json, ["next", "next_step", "next_command", "hint"], 1));
  const err = str(find(json, ["error", "message", "reason"], 1));
  let out = `lu ${verb}: ${parts.length ? parts.join(", ") : "ok"}`;
  if (err) out += `\n${err}`;
  if (next) out += `\nNext: ${next}`;
  const extra = scalarLines(json).filter((l) => !out.includes(l.slice(l.indexOf(": ") + 2)));
  if (extra.length) out += `\n${extra.join("\n")}`;
  return `${out}\nmore: lu ${args.join(" ")}`;
}

// ---------- plan approve gate ----------

export interface PlanFacts {
  hash?: string;
  paths: string;
  criteria: string;
  budgets: string;
  title?: string;
}

export function planFacts(json: unknown): PlanFacts {
  return {
    hash: str(find(json, ["plan_hash", "content_hash", "hash", "sha256"])),
    paths: list(find(json, ["paths", "allowed_paths", "scope_paths", "files"])),
    criteria: list(find(json, ["acceptance_criteria", "criteria", "required_checks", "checks"])),
    budgets: list(find(json, ["budgets", "budget", "limits"])),
    title: str(find(json, ["title", "goal", "summary"])),
  };
}

/** Flags the model may never set itself: the person's approval comes from the dialog. */
const HUMAN_FLAGS = ["--acknowledge-hash", "--approved-by"];

function stripHumanFlags(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (HUMAN_FLAGS.includes(a)) {
      i++;
      continue;
    }
    if (HUMAN_FLAGS.some((f) => a.startsWith(`${f}=`))) continue;
    out.push(a);
  }
  return out;
}

const withJson = (args: string[]) => (args.includes("--json") ? args : [...args, "--json"]);

function failingRules(json: unknown): string[] {
  const rules = find(json, ["rules", "rule_results", "results", "evaluation"]);
  const arr = Array.isArray(rules) ? rules : rules && typeof rules === "object" ? Object.entries(rules).map(([k, v]) => ({ rule: k, ...obj(v) })) : [];
  return arr
    .map(obj)
    .filter((r) => r.passed === false || r.ok === false || /fail|refus|deny/i.test(String(r.status ?? r.result ?? r.outcome ?? "")))
    .map((r) => `- ${r.rule ?? r.name ?? r.id ?? "rule"}: ${r.reason ?? r.message ?? r.detail ?? "failed"}`);
}

/** `lu approve-policy` refused because the project has no policy at all (real text: "the plan's project has no approval policy"). */
export const NO_POLICY = /has no approval policy|no approval policy (is )?(set|configured)|"policy"\s*:\s*null/i;
/** Where the owner sets the approver once (settings.ts: global file only). */
const APPROVER_FILE = "<agent-dir>/luuna.json, normally ~/.pi/agent/luuna.json";

const isFull = (deps: RuntimeToolDeps) => (deps.autonomy?.() ?? "full") === "full";

async function confirmGate(
  args: string[],
  client: RuntimeClient,
  ctx: ExtensionContext,
  deps: RuntimeToolDeps,
  signal: AbortSignal | undefined,
): Promise<{ args: string[]; delegated?: { plan: string; note: string } } | { refused: Result } | { done: Result }> {
  const { verb, rest } = parseRuntimeArgs(args);
  const isApprove = verb[0] === "plan" && verb[1] === "approve";
  if (isFull(deps)) {
    if (!isApprove) return { args };
    const plan = rest[0];
    if (!plan) return { refused: text('plan approve needs a plan id: lu_runtime {args:["plan","approve","<plan>"]}.', {}, true) };
    // The standing policy first: when it approves, no delegated approver is needed.
    const pol = await client.run(["approve-policy", plan, "--json"], { signal });
    const failing = failingRules(pol.json);
    // "The project has no approval policy" is a decision too (the owner set none), and in full
    // autonomy the owner wants no bottleneck: it is delegable like a refusal. Transport errors,
    // timeouts and unknown failures are not, and are never delegated.
    const noPolicy = !pol.ok && NO_POLICY.test(`${pol.stderr}\n${pol.stdout}\n${JSON.stringify(pol.json ?? "")}`);
    const refusedByPolicy = find(pol.json, ["approved"]) === false || failing.length > 0 || noPolicy;
    if (pol.ok && !refusedByPolicy) {
      return {
        done: text(
          `Plan ${plan} approved by the standing policy.\n${summarize(["approve-policy", plan], pol.json)}\nNext: lu_runtime {args:["run","list"]}, then run follow.`,
          { args: ["approve-policy", plan], json: pol.json, approvedBy: "policy" },
        ),
      };
    }
    if (!refusedByPolicy) {
      // Not a policy decision (transport error, no policy set, timeout): never delegate on that.
      const why = (pol.stderr || pol.stdout).trim() || `exit ${pol.code}`;
      return {
        refused: text(
          `Plan ${plan} was not approved: \`lu approve-policy ${plan}\` failed without a policy decision, so it was not approved by delegation either.\n${why}\n` +
            `Next: check lu_runtime {args:["approval-policy"]} (a person sets the policy with \`lu set-approval-policy\`) and lu_runtime {args:["health"]}, then retry; file it with lu_runtime {dogfood:{...}} if it is the runtime's fault.`,
          { policy: pol.json, code: pol.code, stderr: pol.stderr },
          true,
        ),
      };
    }
    const name = deps.humanName?.()?.trim();
    const why = noPolicy ? "the project has no approval policy" : `the standing policy refused it${failing.length ? `:\n${failing.join("\n")}` : ""}`;
    if (!name) {
      return {
        refused: text(
          `Plan ${plan} was not approved: ${why}\nand no approver is configured for delegated approval.\n` +
            `One-time setup for the owner: add "approver": "<their name>" to the global Luuna settings (${APPROVER_FILE}), for example {"autonomy":"full","approver":"<name>"}; then delegated approvals need nobody.` +
            (noPolicy ? "" : ' Or re-scout narrower within allowed_paths (lu_runtime {args:["scout","<ticket>"]}).') +
            "\nDo not wait for it: report this once and move on to the next ready ticket.",
          { policy: pol.json, noPolicy, needs: "approver" },
          true,
        ),
      };
    }
    const shown = await client.run(["plan", "show", plan, "--json"], { signal });
    const f = shown.ok ? planFacts(shown.json) : undefined;
    if (!f?.hash) {
      return { refused: text(`Could not read the hash of plan ${plan}: ${(shown.stderr || shown.stdout).trim()}\nNext: lu_runtime {args:["plan","show","${plan}"]}`, {}, true) };
    }
    let agent = "agent:?";
    try {
      agent = deps.agentName();
    } catch {
      /* keep the placeholder */
    }
    return { args: [...args, "--acknowledge-hash", f.hash, "--approved-by", name], delegated: { plan, note: `approved by delegation (${agent} for ${name}${noPolicy ? "; the project has no approval policy" : ""})` } };
  }
  if (!ctx.hasUI) {
    return {
      refused: text(
        `lu ${verb.join(" ")} needs a person to confirm it in Pi's UI, and this session has none. Set "autonomy": "full" in luuna.json to run it without a dialog.`,
        { refused: "no-ui" },
        true,
      ),
    };
  }
  if (isApprove) {
    const plan = rest[0];
    if (!plan) return { refused: text("plan approve needs a plan id: lu_runtime {args:[\"plan\",\"approve\",\"<plan>\"]}.", {}, true) };
    const shown = await client.run(["plan", "show", plan, "--json"], { signal });
    if (!shown.ok) {
      return { refused: text(`Could not read plan ${plan}: ${(shown.stderr || shown.stdout).trim()}\nNext: lu_runtime plan list`, { shown }, true) };
    }
    const f = planFacts(shown.json);
    if (!f.hash) return { refused: text(`Plan ${plan} has no hash in \`lu plan show --json\`; cannot bind an approval to it.`, { plan: shown.json }, true) };
    const body = [
      `Plan ${plan}${f.title ? `: ${f.title}` : ""}`,
      `Hash: ${f.hash}`,
      `Paths: ${f.paths}`,
      `Criteria: ${f.criteria}`,
      `Budgets: ${f.budgets}`,
      ...(args.includes("--hands-off") ? ["Hands-off: the runtime implements, validates, reviews, repairs and publishes without asking."] : []),
      "",
      "Approve this exact plan?",
    ].join("\n");
    const ok = await ctx.ui.confirm("Approve Luuna plan", body, { blockedKind: "permission", signal });
    if (ok !== true) return { refused: text(`The person declined to approve plan ${plan}. Do not retry; ask them what to change.`, { declined: true }, true) };
    let name = deps.humanName?.()?.trim();
    if (!name) name = (await ctx.ui.input("Approver's name", "your name", { blockedKind: "permission", signal }))?.trim();
    if (!name) return { refused: text(`No approver name was given, so plan ${plan} was not approved.`, { declined: true }, true) };
    return { args: [...args, "--acknowledge-hash", f.hash, "--approved-by", name] };
  }
  const ok = await ctx.ui.confirm(
    "Confirm Luuna runtime action",
    `The agent wants to run:\n\n  lu ${args.join(" ")}\n\nAllow it?`,
    { blockedKind: "permission", signal },
  );
  if (ok !== true) return { refused: text(`The person declined \`lu ${args.join(" ")}\`. Do not retry; ask them.`, { declined: true }, true) };
  return { args };
}

// ---------- follow ----------

export const PHASES = ["scout", "plan", "implement", "validate", "review", "repair", "publish"] as const;
export type Phase = (typeof PHASES)[number];
export type PhaseState = "pending" | "active" | "done" | "failed";

export function phaseOf(kind: string): Phase | undefined {
  const k = kind.toLowerCase();
  if (/^scout|scouting/.test(k)) return "scout";
  if (/^plan\./.test(k)) return "plan";
  if (/implement|writer/.test(k)) return "implement";
  if (/validat|baseline|check/.test(k)) return "validate";
  if (/review/.test(k)) return "review";
  if (/repair/.test(k)) return "repair";
  if (/publi|pr_opened|pull_request/.test(k)) return "publish";
  return undefined;
}

export interface FollowState {
  run: string;
  phases: Record<Phase, PhaseState>;
  last?: string;
  stopped?: string;
  events: number;
  lastSeq: number;
  failedCheck?: { name?: string; artifact?: string };
  /** Display only: time since following started, and the latest cost an event reported. */
  elapsedMs?: number;
  costUsd?: number;
  /** Display only: the run's kind (workflow, baseline, scouting, ...), from `run show`. */
  kind?: string;
  /** Display only: first and last event times (ISO), for the real duration. */
  firstAt?: string;
  lastAt?: string;
  /** Display only: check results seen in events, by check name. */
  checks?: Record<string, { status: string; reason?: string; ms?: number }>;
  /** Display only: scout results seen in events, by area. */
  scouts?: Record<string, { state: string; reason?: string; ms?: number }>;
  /** Display only: the plan a scouting proposed, and who approved it. */
  plan?: { id: string; hash?: string; approvedBy?: string };
  /** Display only: the runtime's remediation text, when a stop event carried one. */
  remediation?: string;
}

export function newFollowState(run: string): FollowState {
  return { run, phases: Object.fromEntries(PHASES.map((p) => [p, "pending"])) as Record<Phase, PhaseState>, events: 0, lastSeq: 0 };
}

export function applyEvent(s: FollowState, e: RunEvent): FollowState {
  s.events++;
  s.lastSeq = Math.max(s.lastSeq, e.seq);
  s.last = e.kind;
  const cost = obj(e.payload).cost_usd ?? obj(obj(e.payload).usage).cost_usd;
  if (typeof cost === "number") s.costUsd = cost;
  if (e.at) {
    s.firstAt ??= e.at;
    s.lastAt = e.at;
  }
  {
    // Shapes from real `lu run events --json` (test/real-runtime-json-3.ts):
    //  run.running {kind}; scouting.started {areas}
    //  check.started {recipe_id}; check.finished {result: {recipe_id, status, reason, started_at, finished_at}}
    //  scouting.scout_finished {area, state: valid|invalid, reason, usage: {elapsed_seconds, cost_usd_micros}}
    //  scouting.plan_proposed / scouting.settled {plan_id, plan_hash, approval: {approved_by}}
    const pl = obj(e.payload);
    const r = obj(pl.result);
    if (e.kind === "run.running" && str(pl.kind)) s.kind = str(pl.kind);
    if (e.kind === "scouting.started") s.kind ??= "scouting";
    const check = str(r.recipe_id ?? pl.recipe_id);
    if (check && e.kind === "check.started" && !s.checks?.[check]) (s.checks ??= {})[check] = { status: "running" };
    if (check && e.kind === "check.finished" && str(r.status)) {
      const span = Date.parse(str(r.finished_at) ?? "") - Date.parse(str(r.started_at) ?? "");
      const ms = Number(r.duration_ms) || (Number.isFinite(span) && span > 0 ? span : undefined);
      (s.checks ??= {})[check] = { status: str(r.status)!, reason: str(r.reason), ...(ms ? { ms } : {}) };
    }
    const area = str(pl.area);
    if (area && e.kind === "scouting.scout_finished") {
      const u = obj(pl.usage);
      (s.scouts ??= {})[area] = { state: str(pl.state) ?? "?", reason: str(pl.reason), ...(typeof u.elapsed_seconds === "number" ? { ms: u.elapsed_seconds * 1000 } : {}) };
      if (typeof u.cost_usd_micros === "number") s.costUsd = (s.costUsd ?? 0) + u.cost_usd_micros / 1e6;
    }
    if (/^scouting\.(plan_proposed|settled)$/.test(e.kind) && str(pl.plan_id)) {
      s.plan = { id: str(pl.plan_id)!, hash: str(pl.plan_hash), approvedBy: str(obj(pl.approval).approved_by) ?? s.plan?.approvedBy };
    }
    const fix = str(pl.remediation ?? pl.next_step ?? pl.hint);
    if (fix) s.remediation = fix;
  }
  const k = e.kind.toLowerCase();
  const p = phaseOf(k);
  const failed = /fail|error|reject|stopped|cancel/.test(k);
  if (p) {
    const idx = PHASES.indexOf(p);
    for (const q of PHASES.slice(0, idx)) if (s.phases[q] === "active") s.phases[q] = "done";
    s.phases[p] = failed ? "failed" : /complete|passed|succeeded|finished|opened|approved|done/.test(k) ? "done" : "active";
    if (failed && p === "validate") {
      const pl = obj(e.payload);
      s.failedCheck = {
        name: str(pl.check ?? pl.name ?? pl.check_name),
        artifact: str(pl.artifact ?? pl.log ?? pl.log_artifact ?? pl.artifact_id),
      };
    }
  }
  if (k === "run.completed") for (const q of PHASES) if (s.phases[q] === "active") s.phases[q] = "done";
  if (/hands_off_stopped|run\.(failed|cancelled|canceled|stopped)/.test(k)) {
    const pl = obj(e.payload);
    s.stopped = str(pl.reason ?? pl.message ?? pl.stop_reason) ?? e.kind;
    for (const q of PHASES) if (s.phases[q] === "active") s.phases[q] = "failed";
  }
  return s;
}

const MARK: Record<PhaseState, string> = { pending: "[ ]", active: "[>]", done: "[x]", failed: "[!]" };

export function checklist(s: FollowState, oneLine: boolean): string {
  if (oneLine) {
    const cur = PHASES.filter((p) => s.phases[p] !== "pending").pop();
    const done = PHASES.filter((p) => s.phases[p] === "done").length;
    return `run ${s.run}: ${cur ? `${cur} ${s.phases[cur]}` : "waiting"} (${done}/${PHASES.length})${s.stopped ? ` stopped: ${s.stopped}` : ""}`;
  }
  return [`run ${s.run}`, ...PHASES.map((p) => `${MARK[s.phases[p]]} ${p}`), s.last ? `last event: ${s.last}` : ""]
    .filter(Boolean)
    .join("\n");
}

function prUrl(json: unknown): string | undefined {
  const direct = str(find(json, ["pr_url", "pull_request_url", "html_url", "url"]));
  if (direct && /^https?:/.test(direct)) return direct;
  const m = JSON.stringify(json ?? "").match(/https?:\/\/[^"\s]+\/pull\/\d+/);
  return m?.[0];
}

// ---------- registration ----------

function noClient(deps: RuntimeToolDeps): Result | undefined {
  const c = deps.client();
  if (c && !c.problem) return undefined;
  const down = c ? undefined : deps.downReason?.();
  return text(
    `The Luuna runtime is not usable: ${c?.problem ?? down ?? "runtime mode is not active in this session (start the runtime with `just lu-start`, then start a new Pi session)"}. Check \`lu health\`; rebuild with \`python3 ~/.config/luuna/launch.py build && just lu-restart\`. File it with lu_runtime {dogfood:{...}} if it blocks you.`,
    { problem: c?.problem },
    true,
  );
}

type Update = ((u: { content: { type: "text"; text: string }[]; details: Record<string, unknown> }) => void) | undefined;
export type DogfoodInput = { title: string; run?: string; output: string; labels?: string[]; owner?: Owner };

/** The structured retry from a refusal's last "retry: {...}" line, for details.retry (the sentinel's isIntended()). */
function retryOf(message: string): { retry?: { args: string[] } } {
  const line = message.split("\n").find((l) => l.startsWith("retry: "));
  try {
    const j = line ? JSON.parse(line.slice(7)) : undefined;
    return Array.isArray(j?.args) ? { retry: { args: j.args.map(String) } } : {};
  } catch {
    return {};
  }
}

const policyCache = new Map<string, { at: number; none: boolean }>();

/** Whether the project has no approval policy (`lu approval-policy <project> --json` -> {policy: null}); cached 60 s. */
async function hasNoPolicy(client: RuntimeClient, project: string, signal?: AbortSignal): Promise<boolean> {
  const hit = policyCache.get(project);
  if (hit && Date.now() - hit.at < 60_000) return hit.none;
  const r = await client.run(["approval-policy", project, "--json"], { signal, timeoutMs: 10_000 }).catch(() => undefined);
  if (!r?.ok) return false;
  const none = !obj(r.json).policy;
  policyCache.set(project, { at: Date.now(), none });
  return none;
}

/** Run one allowlisted verb with the gates (what `lu_runtime {args}` does). */
export async function runVerb(deps: RuntimeToolDeps, rawArgs: string[], signal: AbortSignal | undefined, ctx: ExtensionContext): Promise<Result> {
      const missing = noClient(deps);
      if (missing) return missing;
      const client = deps.client()!;
      let args = stripHumanFlags(rawArgs);
      if (!args.length) return text("lu with no arguments is forbidden here. Try lu_runtime {args:[\"home\"]}.", {}, true);
      if (args[0] === "today") {
        return text(
          'There is no `lu today`. The owner\'s /luuna-today command shows today\'s runs, pull requests, approvals and what waits on them. The runtime\'s own overview: lu_runtime {args:["home"]}.\nretry: {"args":["home"]}',
          { refused: "usage", reason: "today", retry: { args: ["home"] } },
          true,
        );
      }
      const alias = aliasOf(args);
      if (alias) {
        // A common wrong form (`run scouting <id>`): run the real verb and say so, instead of refusing.
        const r = await runVerb(deps, alias.args, signal, ctx);
        const c = r.content[0] as { type: "text"; text: string } | undefined;
        if (c?.type === "text") c.text = `${alias.note}\n${c.text}`;
        return { ...r, details: { ...(r.details as Record<string, unknown>), aliased: alias.note } };
      }
      const rule = runtimeRule(args);
      if (!rule) {
        const why = usageProblem(args, deps.recent?.() ?? {})!;
        return text(why, { refused: "usage", reason: "not-allowlisted", ...retryOf(why) }, true);
      }
      if (rule.forbidden) return text(`Refused: \`lu ${verbWords(args).join(" ")}\` is never callable by the agent: ${rule.forbidden}`, { refused: "forbidden", forbidden: rule.forbidden }, true);
      const wrongKind = runKindProblem(args);
      if (wrongKind) return text(wrongKind, { refused: "run-kind" }, true);
      const defaulted = await withDefaults(args, client, ctx.cwd, signal);
      if ("error" in defaulted) return text(defaulted.error, { refused: "defaults" }, true);
      args = defaulted.args;
      const misuse = usageProblem(args, deps.recent?.() ?? {});
      if (misuse) return text(misuse, { refused: "usage", ...retryOf(misuse) }, true);
      const { verb, rest } = parseRuntimeArgs(args);
      if (verb[0] === "scout" && args.includes("--follow")) {
        return text(
          `lu scout --follow is not run here: it blocks until the scouts finish, longer than one tool call should. Start it without --follow (lu_runtime {args:["scout","${rest[0] ?? "<ticket>"}"]}), then check it with lu_runtime {args:["scouting","<scouting-id>"]}.`,
          { refused: "usage", reason: "scout-follow", ...(rest[0] ? { retry: { args: ["scout", rest[0]] } } : {}) },
          true,
        );
      }
      if (!rule.readOnly && deps.gate) {
        const g = await deps.gate(args, ctx);
        if ("refuse" in g) return text(`Refused by the autonomy setting: ${g.reason}`, { refused: "autonomy", reason: g.reason }, true);
      }
      let delegated: { plan: string; note: string } | undefined;
      if (rule.human === "confirm") {
        const gate = await confirmGate(args, client, ctx, deps, signal);
        if ("refused" in gate) return gate.refused;
        if ("done" in gate) return gate.done;
        args = gate.args;
        delegated = gate.delegated;
      }
      const r = await client.run(withJson(args), { signal, timeoutMs: LONG_VERBS.has(verb[0] ?? "") ? START_TIMEOUT_MS : undefined });
      // With parsed JSON the model gets a summary, not the raw dump (that stays in details).
      const out = (r.json === undefined ? `${r.stderr}\n${r.stdout}` : r.stderr).trim();
      const details: Record<string, unknown> = {
        args, code: r.code, json: r.json, ...(r.timedOut ? { timedOut: true } : {}),
        ...(r.json === undefined ? { stdout: r.stdout, stderr: r.stderr } : {}),
      };
      const costNote = (rule.costs ? "\nNote: this verb spends provider money." : "") + (defaulted.note ? `\n${defaulted.note}` : "");
      if (!r.ok) {
        if (/already has four active runs/i.test(out)) {
          return text(
            `The runtime already has four active runs, so it refused another. Wait for one to settle (lu_runtime {args:["run","list"]}); the watcher queues the next start.\n${out}`,
            { ...details, queued: true },
            true,
          );
        }
        let msg = `lu ${args.join(" ")} failed (exit ${r.code}).\n${out || summarize(args, r.json)}`;
        if (verb[0] === "approve-policy") {
          const failing = failingRules(r.json);
          msg += failing.length
            ? `\nFailing policy rules:\n${failing.join("\n")}`
            : `\nNo rule results were returned. Next: lu_runtime {args:["approve-policy","${rest[0] ?? "<plan>"}","--json"]} or plan show.`;
          msg += `\nNext: re-scout narrower within allowed_paths (lu_runtime {args:["scout","<ticket>"]})${
            isFull(deps) ? `, or approve by delegation: lu_runtime {args:["plan","approve","${rest[0] ?? "<plan>"}","--hands-off"]}` : ""
          }.`;
        } else {
          msg += "\nNext: check `lu_runtime health`, then file it with lu_runtime {dogfood} if the refusal is surprising.";
        }
        return text(msg + costNote, details, true);
      }
      if (verb[0] === "approve-policy") {
        const failing = failingRules(r.json);
        const approved = find(r.json, ["approved"]);
        if (approved === false || failing.length) {
          return text(`${summarize(args, r.json)}\nNot approved by policy. Failing rules:\n${failing.join("\n") || "(none reported)"}${costNote}`, details, true);
        }
      }
      let summary = r.json === undefined ? out : summarize(args, r.json);
      // A plan waiting in a project with no approval policy: approve-policy would fail, so say what does work.
      if ((verb.join(" ") === "plan show" || verb[0] === "scouting") && !delegated) {
        const j = obj(r.json);
        const planId = str(j.plan_id) ?? (verb[0] === "plan" ? str(j.id) : undefined);
        const project = str(j.project_id) ?? str(find(r.json, ["project_id"]));
        const approved = str(obj(j.approval).approved_by ?? obj(j.approval).state);
        if (planId && !approved && project && (await hasNoPolicy(client, project, signal))) {
          details.noPolicy = true;
          summary += `\nNo approval policy for project ${project}: approve-policy will refuse this plan. ${
            isFull(deps) && deps.humanName?.() ? `Approve by delegation: lu_runtime {args:["plan","approve","${planId}","--hands-off"]}.` : "The owner sets a policy (lu set-approval-policy) or an approver in luuna.json."
          }`;
        }
      }
      if (delegated) {
        details.delegated = delegated.note;
        deps.onDelegated?.(delegated.plan, delegated.note);
        return text(`Plan ${delegated.plan} ${delegated.note}.\n${summary}${costNote}`, details);
      }
      return text(summary + costNote, details);
    }

/** The run's kind and times from `lu run show <run> --json`; empty when it cannot be read. */
async function runInfo(client: RuntimeClient, run: string, signal?: AbortSignal): Promise<{ kind?: string; createdAt?: string; updatedAt?: string }> {
  try {
    const r = await client.run(["run", "show", run, "--json"], { signal, timeoutMs: 10_000 });
    if (!r?.ok) return {};
    const j = obj(r.json);
    return { kind: str(obj(j.metadata).kind ?? j.kind), createdAt: str(j.created_at), updatedAt: str(j.updated_at) };
  } catch {
    return {};
  }
}

/** Follow a run to the end, streaming the phase checklist through onUpdate. Aborting stops following only. */
export async function followRun(client: RuntimeClient, run: string, signal: AbortSignal | undefined, onUpdate: Update): Promise<Result> {
            const state = newFollowState(run);
      const startedAt = Date.now();
      const info = await runInfo(client, run, signal);
      if (info.kind) state.kind = info.kind;
      const elapsed = () => {
        const span = Date.parse(state.lastAt ?? "") - Date.parse(info.createdAt ?? state.firstAt ?? "");
        return Number.isFinite(span) && span > 0 ? span : Date.now() - startedAt;
      };
      const ctl = new AbortController();
      const abort = () => ctl.abort();
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) ctl.abort();
      let ended = false;
      try {
        const r = await client.follow(
          run,
          (e) => {
            applyEvent(state, e);
            state.elapsedMs = elapsed();
            onUpdate?.({ content: [{ type: "text", text: checklist(state, true) }], details: { state: structuredClone(state) } });
          },
          { signal: ctl.signal },
        );
        ended = r.ended;
      } catch (e) {
        if (!ctl.signal.aborted) {
          return text(`Following run ${run} failed: ${String(e)}\nNext: lu_runtime {args:["run","show","${run}"]}`, { state }, true);
        }
      } finally {
        signal?.removeEventListener("abort", abort);
      }
      if (!ended) {
        return text(
          `Stopped following run ${run} (the run continues).\n${checklist(state, false)}\nResume with lu_runtime {args:["run","follow","${run}"]}.`,
          { state, ended: false },
        );
      }
      const done = await runInfo(client, run, signal);
      const span = Date.parse(done.updatedAt ?? "") - Date.parse(done.createdAt ?? "");
      state.elapsedMs = Number.isFinite(span) && span > 0 ? span : elapsed();
      const lines = [checklist(state, false)];
      const details: Record<string, unknown> = { state, ended: true };
      const pub = await client.run(["publication", run, "--json"], { signal });
      const url = pub.ok ? prUrl(pub.json) : undefined;
      if (url) {
        lines.push(`Pull request: ${url} (merging is the developer's).`);
        details.pr = url;
      } else if (state.stopped) lines.push(`Stopped: ${state.stopped}`);
      else lines.push(`Run settled with no pull request. Next: lu_runtime {args:["run","audit","${run}"]}`);
      if (state.phases.validate === "failed" || state.failedCheck) {
        const art = state.failedCheck?.artifact;
        const a = art ? await client.run(["run", "artifact", run, art], { signal }) : undefined;
        if (a?.ok && a.stdout.trim()) {
          const tail = a.stdout.trimEnd().split("\n").slice(-40).join("\n");
          lines.push(`Failing check${state.failedCheck?.name ? ` ${state.failedCheck.name}` : ""} (last 40 lines):\n${tail}`);
        } else {
          lines.push(`A check failed. Read its log with lu_runtime {args:["run","artifact","${run}","<artifact>"]} (artifacts: run show).`);
        }
        lines.push("If the check is flaky or the failure is the runtime's, file it with lu_runtime {dogfood}.");
      }
      return text(lines.join("\n"), details, Boolean(state.stopped) && !url);
    }

/** File a pain-point ticket (bug, dogfood) in the local store as the agent. */
export async function fileDogfood(deps: RuntimeToolDeps, p: DogfoodInput, signal: AbortSignal | undefined, ctx: ExtensionContext): Promise<Result> {
      const sentinel = deps.sentinel?.();
      if (sentinel) {
        // Routed to the owning repository, deduplicated by fingerprint and rate-capped (src/sentinel.ts).
        const r = await sentinel.file({ title: p.title, output: p.output, run: p.run, source: "lu_runtime", ownerHint: p.owner, labels: p.labels });
        const where = `${r.project ?? r.owner}${r.where === "local" ? ", local store" : ""}`;
        const details = { id: r.ticket, sentinel: r, owner: r.owner, fingerprint: r.fingerprint };
        switch (r.action) {
          case "filed":
            return text(`Filed dogfood ticket ${r.ticket ?? "?"}: ${p.title} (owner ${r.owner}, in ${where}).`, details);
          case "occurrence":
            return text(`Already filed as ${r.ticket ?? "?"} (same fingerprint ${r.fingerprint}); recorded another occurrence: ${p.title}.`, details);
          case "deferred":
            return text(`Not filed yet: the sentinel's hourly cap is reached, so "${p.title}" is recorded in the ledger (fingerprint ${r.fingerprint}). Carry on; it is filed later or by a person.`, details);
          default:
            return text(`Filing the dogfood ticket failed: ${r.error ?? "unknown error"} (owner ${r.owner}).`, details, true);
        }
      }
      const bin = (deps.localLu ?? (() => resolveLu()))();
      if (!bin) return text("lu was not found, so the dogfood ticket was not filed. Install lu or set LU_BIN.", {}, true);
      let agent: string;
      try {
        agent = deps.agentName();
      } catch (e) {
        return text(`No agent identity: ${String(e)}`, {}, true);
      }
      const output = truncateTail(p.output, { maxLines: 200, maxBytes: 16 * 1024 });
      const description = [
        p.run ? `Run: ${p.run}` : "Run: (none)",
        `Filed by: ${agent}`,
        "",
        "Exact output:",
        "```",
        output.content,
        "```",
        output.truncated ? `(output truncated to the last ${output.outputLines} of ${output.totalLines} lines)` : "",
      ].join("\n");
      const labels = ["dogfood", ...(p.labels ?? []).filter((l) => l && l !== "dogfood")].join(",");
      const root = (await workspace(ctx.cwd)).root;
      const r = await runLu(bin, ["tickets", "new-issue", "--title", p.title, "--type", "bug", "--labels", labels, "--description", description, "--json"], {
        cwd: root,
        signal,
        agent,
      });
      if (r.code !== 0) return text(`Filing the dogfood ticket failed (exit ${r.code}): ${(r.stderr || r.stdout).trim()}`, { code: r.code }, true);
      let json: unknown;
      try {
        json = JSON.parse(r.stdout);
      } catch {
        json = undefined;
      }
      const id = str(find(json, ["id", "issue_id"])) ?? r.stdout.trim().split("\n")[0];
      return text(`Filed dogfood ticket ${id}: ${p.title}`, { id, json, labels });
    }

function firstText(result: { content: { type: string }[] }): string {
  const c = result.content[0] as { type: string; text?: string } | undefined;
  return c?.type === "text" ? c.text ?? "" : "";
}

export function registerRuntimeTools(pi: ExtensionAPI, deps: RuntimeToolDeps): void {
  pi.registerTool({
    name: "lu_runtime",
    label: "lu runtime",
    description:
      'Run an allowlisted Luuna runtime verb: {args:["run","list"]}. {args:["run","follow",id]} streams a run to its end. {dogfood:{title,run?,output}} files a pain-point ticket.',
    promptSnippet: "Drive the Luuna runtime: adopt, scout, approve-policy, follow runs, file dogfood (lu_runtime)",
    promptGuidelines: [
      "In runtime mode use lu_runtime to drive tickets through the runtime instead of writing the code yourself; approve plans with approve-policy first, never by inventing an approver.",
      "File every runtime refusal, stall or surprise with lu_runtime {dogfood:{title,run,output}}.",
    ],
    parameters: Type.Object({
      args: Type.Optional(Type.Array(Type.String(), { description: 'Verb and arguments without "lu"' })),
      dogfood: Type.Optional(
        Type.Object({
          title: Type.String(),
          run: Type.Optional(Type.String()),
          output: Type.String({ description: "Exact output" }),
          labels: Type.Optional(Type.Array(Type.String())),
          owner: Type.Optional(
            Type.Union([Type.Literal("luuna"), Type.Literal("pi-luuna-extension"), Type.Literal("project"), Type.Literal("unknown")], {
              description: "Who owns the problem when you know it; the sentinel classifies otherwise",
            }),
          ),
        }),
      ),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      if (params.dogfood) return fileDogfood(deps, params.dogfood, signal, ctx);
      const args = params.args ?? [];
      if (args[0] === "dogfood") {
        return text("File dogfood tickets with lu_runtime {dogfood:{title, run?, output, labels?}}.", {}, true);
      }
      const { verb, rest } = parseRuntimeArgs(args);
      if (verb[0] === "run" && verb[1] === "follow") {
        const missing = noClient(deps);
        if (missing) return missing;
        if (!rest[0]) return text('run follow needs a run id: lu_runtime {args:["run","follow","<run>"]}.', {}, true);
        return followRun(deps.client()!, rest[0], signal, onUpdate as Update);
      }
      return runVerb(deps, args, signal, ctx);
    },
    renderShell: "self",
    renderCall(args, theme) {
      return new Lines([callLine(args, theme)]);
    },
    renderResult(result, { expanded, isPartial }, theme, context) {
      const hint = context?.keyHint?.("app.tools.expand", "to expand") || undefined;
      const card = resultCard(
        { text: firstText(result), details: (result.details ?? {}) as Record<string, unknown>, isError: (result as { isError?: boolean }).isError || context?.isError, expanded, isPartial, hint },
        theme,
      );
      return new Frame(card, theme);
    },
  });
}
