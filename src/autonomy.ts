/**
 * The autonomy mirror (docs/self-evolving.md section 3; Luuna ADRs 0106-0108).
 *
 * Source of truth: the runtime's `lu autonomy` once that verb exists (detected with `lu help --all`,
 * never starting the runtime), shown as "runtime-owned". Until then, the local mirror in the owner's
 * global luuna.json (src/settings.ts), with the runtime's luuna-autonomy/1 field names. Only a person
 * writes either; nothing here writes settings, and lu_runtime has no path to pause, resume or change
 * autonomy (the `autonomy` verb is not allowlisted, and the bash guard blocks it).
 * TODO: read/write through the runtime route when ccf35270 (setting) / a312a389 (confirm inbox) land;
 * this module then becomes a thin view of PUT /api/v1/projects/{id}/autonomy.
 *
 * - autonomyGate(args, ctx): every lu_runtime verb passes it first. It enforces the level, the pause,
 *   the failure streak and the caps (attempts per ticket, concurrent runs, daily spend).
 * - The change log: every changed mirror value is appended to <agent-dir>/luuna/autonomy-log.jsonl
 *   when settings load (who: the file that set it; when).
 * - The kill switch (/luuna-pause, /luuna-resume), the failure streak, quiet hours (notifications are
 *   queued for /luuna-today), and /luuna-today itself.
 *
 * State lives in <agent-dir>/luuna/: autonomy-state.json (pause, streak), autonomy-log.jsonl,
 * autonomy-queue.jsonl (notifications held in quiet hours) and autonomy-ledger.jsonl (approvals and
 * refusals this extension saw, for /luuna-today).
 */
import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Frame, cardText, money, shortId } from "./render.ts";
import { todayCard, type TodayData, type TodaySentinel } from "./today.ts";
import { mayHavePr, openPublication } from "./publication.ts";
import { isExecutingState, isActiveState } from "./run-states.ts";
import { parseRuntimeArgs, positionals, runtimeEnv, runtimeRule, type RuntimeClient } from "./runtime-client.ts";
import { DEFAULT_AUTONOMY, FAILED_CYCLES_BEFORE_PAUSE, LEVELS, levelOf, lowerLevel, QUIET, type AutonomyConfig, type AutonomyLevel, type SettingsResult } from "./settings.ts";

export type GateResult = { ok: true } | { refuse: true; reason: string };

/** The facts one gate decision needs. Pure input to decide(). */
export interface GateFacts {
  level: AutonomyLevel;
  caps: AutonomyConfig;
  paused?: { reason: string; at: string };
  streak: number;
  /** Runs of this project executing now. */
  executing?: number;
  /** Earlier attempts (runs) on the ticket this verb is for. */
  attempts?: number;
  ticket?: string;
  /** Dollars spent today by this project's runs. */
  spendToday?: number;
  runtimeOwned?: boolean;
  /** ADR 0106 enabled; false is read-only. */
  enabled?: boolean;
}

/** Verbs that the propose level still allows (no approval, publish or cancel). */
const PROPOSE_OK = new Set(["tickets adopt", "tickets create", "scout", "scouting-cancel", "plan create"]);
/** Verbs that start a run or spend money: the caps apply to these. */
const STARTS = new Set(["approve-policy", "plan approve", "scout", "baseline", "run validate", "run repair", "run implement"]);

/** The words naming a verb: "plan approve", "scout". */
export function verbKey(args: readonly string[]): string {
  return parseRuntimeArgs(args).verb.join(" ");
}

/** Read-only verbs pass at every level; anything else is a write. */
export function isWriteVerb(args: readonly string[]): boolean {
  const rule = runtimeRule([...args]);
  return !rule || !rule.readOnly;
}

/** Pure: whether `lu <args>` may run under these facts. */
export function decide(args: readonly string[], f: GateFacts): GateResult {
  if (!isWriteVerb(args)) return { ok: true };
  const verb = verbKey(args);
  const owner = f.runtimeOwned ? "the runtime's autonomy setting (lu autonomy)" : "the owner's luuna.json";
  if (f.paused) {
    return refuse(`Luuna autonomy is paused (${f.paused.reason}, since ${f.paused.at}). Only the owner resumes it, with /luuna-resume. Report state; start nothing.`);
  }
  if (f.streak >= FAILED_CYCLES_BEFORE_PAUSE) {
    return refuse(`${f.streak} failed cycles in a row (failedCyclesBeforePause ${FAILED_CYCLES_BEFORE_PAUSE}): autonomy pauses itself. The owner resumes it with /luuna-resume.`);
  }
  if (f.enabled === false) return refuse(`Autonomy is disabled (enabled: false in ${owner}): lu_runtime is read-only.`);
  if (f.level === "off") return refuse(`Autonomy is "off" (${owner}): lu_runtime is read-only. Show state only.`);
  if (f.level === "ask") return refuse(`Autonomy is "ask" (${owner}): explain state and list the decisions for the owner; start nothing.`);
  if (f.level === "propose") {
    const human = runtimeRule([...args])?.human === "confirm";
    if (!PROPOSE_OK.has(verb) && !human && verb !== "approve-policy") {
      return refuse(`Autonomy is "propose" (${owner}): you may adopt, scout and create plans; \`lu ${verb}\` is the owner's.`);
    }
    if (verb === "approve-policy") return refuse(`Autonomy is "propose" (${owner}): approvals are the owner's. Ask them to approve the plan (lu_runtime plan approve opens their dialog).`);
  }
  if (!STARTS.has(verb)) return { ok: true };
  if (f.executing !== undefined && f.executing >= f.caps.max_concurrent && verb !== "scout") {
    return refuse(`${f.executing} run(s) of this project are executing; the cap is max_concurrent ${f.caps.max_concurrent}. Wait for one to settle (lu_runtime run list), then retry.`);
  }
  if (f.attempts !== undefined && f.attempts >= f.caps.max_cycles_per_ticket) {
    return refuse(`Ticket ${f.ticket ?? "?"} has had ${f.attempts} attempts (max_cycles_per_ticket ${f.caps.max_cycles_per_ticket}). Stop on it, report it to the owner, and move to the next ready ticket.`);
  }
  if (f.caps.daily_spend_cap !== null && f.spendToday !== undefined && f.spendToday >= f.caps.daily_spend_cap) {
    return refuse(`Today's spend ${money(f.spendToday)} has reached the daily cap ${money(f.caps.daily_spend_cap)}. Start nothing more that spends today; report to the owner.`);
  }
  return { ok: true };
}

function refuse(reason: string): GateResult {
  return { refuse: true, reason };
}

// ---------------------------------------------------------------- quiet hours, dates

/** Pure: whether `now` falls inside "HH:MM-HH:MM" (local time; may cross midnight). */
export function inQuietHours(spec: string | null | undefined, now: Date): boolean {
  if (!spec || !QUIET.test(spec)) return false;
  const [a, b] = spec.split("-").map((t) => {
    const [h, m] = t.split(":").map(Number);
    return h! * 60 + m!;
  });
  const m = now.getHours() * 60 + now.getMinutes();
  if (a === b) return false;
  return a! < b! ? m >= a! && m < b! : m >= a! || m < b!;
}

const sameDay = (at: unknown, now: Date) => {
  if (typeof at !== "string" && typeof at !== "number") return false;
  const d = new Date(at);
  return !Number.isNaN(d.getTime()) && d.toDateString() === now.toDateString();
};

// ---------------------------------------------------------------- runs

interface RunRow {
  id: string;
  project?: string;
  state: string;
  kind?: string;
  ticket?: string;
  plan?: string;
  createdAt?: string;
  prUrl?: string;
  raw: Record<string, unknown>;
}

const obj = (v: unknown): Record<string, any> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, any>) : {});
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Pure: the rows of `lu run list --json`. */
export function runRows(json: unknown): RunRow[] {
  const list = Array.isArray(json) ? json : Array.isArray(obj(json).runs) ? obj(json).runs : [];
  return (list as unknown[]).map((r) => {
    const o = obj(r);
    const m = obj(o.metadata);
    return {
      id: String(o.id ?? o.run_id ?? ""),
      project: str(o.project_id ?? o.project),
      state: String(o.state ?? o.status ?? "unknown"),
      kind: str(m.kind ?? o.kind),
      ticket: str(m.ticket_id ?? o.ticket_id),
      plan: str(m.plan_id ?? o.plan_id),
      createdAt: str(o.created_at),
      prUrl: str(o.pr_url ?? m.pr_url ?? obj(o.publication).pr_url),
      raw: o,
    };
  }).filter((r) => r.id);
}

/** Pure: usage.cost_usd from `lu run show --json` (also accepts a top-level cost_usd). */
export function costOf(json: unknown): number {
  const o = obj(json);
  const u = obj(o.usage);
  const c = u.cost_usd ?? o.cost_usd ?? obj(obj(o.run).usage).cost_usd ?? obj(o.metadata).cost_usd;
  if (typeof c === "number" && Number.isFinite(c)) return c;
  const micros = u.cost_usd_micros ?? o.cost_usd_micros;
  return typeof micros === "number" && Number.isFinite(micros) ? micros / 1e6 : 0;
}

const FAILED = /^(failed|failure|error|errored|stopped|aborted|cancelled|canceled|abandoned|interrupted|rejected|expired|timed_out)$/i;
const NEEDS_HUMAN = /needs_human|needs-human|awaiting|approval|policy_refused|blocked/i;

// ---------------------------------------------------------------- files

export interface AutonomyPaths {
  dir: string;
  log: string;
  state: string;
  queue: string;
  ledger: string;
}

export function autonomyPaths(agentDir = getAgentDir()): AutonomyPaths {
  const dir = join(agentDir, "luuna");
  return { dir, log: join(dir, "autonomy-log.jsonl"), state: join(dir, "autonomy-state.json"), queue: join(dir, "autonomy-queue.jsonl"), ledger: join(dir, "autonomy-ledger.jsonl") };
}

interface State {
  paused?: { reason: string; at: string; by: string };
  streak: number;
}

function readJsonl(path: string): Record<string, unknown>[] {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean).flatMap((l) => {
      try {
        return [obj(JSON.parse(l))];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

function append(paths: AutonomyPaths, file: string, row: Record<string, unknown>): void {
  try {
    mkdirSync(paths.dir, { recursive: true });
    appendFileSync(file, `${JSON.stringify(row)}\n`);
  } catch {
    /* best effort: never break the session over a log line */
  }
}

/**
 * Append one line per mirror value that differs from the last logged value: {at, who, field, from, to}.
 * `who` is the file that set it ("default" when a value returned to its default). Returns the new lines.
 */
export function logChanges(result: SettingsResult, paths: AutonomyPaths, now = new Date()): Record<string, unknown>[] {
  const a = result.autonomy ?? DEFAULT_AUTONOMY;
  const last = new Map<string, string>();
  for (const row of readJsonl(paths.log)) if (typeof row.field === "string") last.set(row.field, JSON.stringify(row.to));
  const out: Record<string, unknown>[] = [];
  for (const field of Object.keys(DEFAULT_AUTONOMY) as (keyof AutonomyConfig)[]) {
    const to = a[field];
    const before = last.get(field) ?? JSON.stringify(DEFAULT_AUTONOMY[field]);
    if (JSON.stringify(to) === before) continue;
    const row = { at: now.toISOString(), who: result.autonomyOrigin?.[field] ?? "default", field, from: JSON.parse(before), to };
    append(paths, paths.log, row);
    out.push(row);
  }
  return out;
}

// ---------------------------------------------------------------- runtime-owned

export interface RuntimeAutonomy {
  owned: boolean;
  config?: Partial<AutonomyConfig>;
  paused?: boolean;
}

function exec(bin: string, args: string[], cwd: string, ms = 5000): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile(bin, args, { cwd, timeout: ms, env: { ...runtimeEnv(), LUUNA_NO_AUTO_START: "1" } }, (err, stdout) => {
      resolve({ code: err ? (typeof (err as any).code === "number" ? (err as any).code : 1) : 0, stdout: String(stdout ?? "") });
    });
  });
}

/** Pure: whether `lu help --all` lists an `autonomy` command. */
export function helpHasAutonomy(help: string): boolean {
  return /^\s+autonomy(\s|$)/m.test(help);
}

/** Detect `lu autonomy` (no auto-start) and, when present, read its setting as the source of truth. */
export async function detectRuntimeAutonomy(bin: string | undefined, cwd: string): Promise<RuntimeAutonomy> {
  if (!bin) return { owned: false };
  const help = await exec(bin, ["help", "--all"], cwd);
  if (help.code !== 0 || !helpHasAutonomy(help.stdout)) return { owned: false };
  const shown = await exec(bin, ["autonomy", "show", "--json"], cwd);
  let j: Record<string, any> = {};
  try {
    j = obj(JSON.parse(shown.stdout));
  } catch {
    return { owned: true };
  }
  const src = obj(j.autonomy ?? j);
  const config: Partial<AutonomyConfig> = {};
  const level = levelOf(src.level);
  if (level) config.level = level;
  // luuna-autonomy/1 field names (ADR 0106/0107), the same as the local mirror's.
  for (const k of ["max_cycles_per_ticket", "max_concurrent"] as const) if (typeof src[k] === "number") config[k] = src[k];
  for (const k of ["enabled", "pick_up", "paused"] as const) if (typeof src[k] === "boolean") config[k] = src[k];
  if (typeof src.daily_spend_cap === "number" || src.daily_spend_cap === null) config.daily_spend_cap = src.daily_spend_cap;
  if (typeof src.quiet_hours === "string" || src.quiet_hours === null) config.quiet_hours = src.quiet_hours;
  if (isObj(src.projects)) {
    config.projects = Object.fromEntries(Object.entries(src.projects).flatMap(([p, v]) => (levelOf(v) ? [[p, levelOf(v)!]] : [])));
  }
  return { owned: true, config, paused: src.paused === true || j.paused === true };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------- the controller

export interface AutonomyDeps {
  client: () => RuntimeClient | undefined;
  /** The runtime project id of this session. */
  project: () => string | undefined;
  /** The lu binary for `lu autonomy` (the runtime client's). */
  bin: () => string | undefined;
  agentDir?: string;
  now?: () => Date;
  /** File a ticket (sentinel), returns its id. */
  fileTicket?: (t: { title: string; output: string; labels?: string[] }, ctx: ExtensionContext) => Promise<string | undefined>;
  /** /luuna-today: sentinel ledger records of today (local day). */
  sentinelToday?: (ctx: ExtensionContext) => Promise<TodaySentinel[]> | TodaySentinel[];
  /** The configured approver (luuna.json), for what a waiting plan needs. */
  approver?: () => string | undefined;
  /** One line for /luuna-today: where the coach digest is. */
  coachDigest?: (ctx: ExtensionContext) => Promise<string | undefined> | string | undefined;
}

export interface Autonomy {
  /** Read settings (and the runtime's autonomy when owned); log changes. Called at session start. */
  load(result: SettingsResult, ctx: ExtensionContext): Promise<void>;
  config(): AutonomyConfig;
  /** The effective level for this project (per-project level, never above the global one). */
  level(): AutonomyLevel;
  runtimeOwned(): boolean;
  paused(): State["paused"];
  streak(): number;
  gate(args: string[], ctx: Pick<ExtensionContext, "cwd" | "signal">): Promise<GateResult>;
  pause(ctx: ExtensionContext, opts: { cancelRunning: boolean; reason?: string; by?: string }): Promise<string>;
  resume(ctx: ExtensionContext): Promise<string>;
  /** A workflow this session drove ended: failed/stopped counts toward the streak, success resets it. */
  recordCycle(run: string, state: string, ctx: ExtensionContext, why?: string): Promise<void>;
  /** Watch the runs: call with the watcher's active runs; settled session runs become cycles. */
  observe(active: { id: string; kind: string; createdAt?: string }[], ctx: ExtensionContext): void;
  /** Note an approval or refusal for /luuna-today. */
  note(kind: "policy" | "delegated" | "refused", subject: string, detail?: string): void;
  notify(ctx: ExtensionContext, text: string, level: "info" | "warning" | "error"): void;
  /** /luuna-today as plain lines (RPC, print mode, tests). */
  today(ctx: ExtensionContext): Promise<string[]>;
  /** /luuna-today's data, for the framed card (src/today.ts). */
  todayData(ctx: ExtensionContext): Promise<TodayData>;
}

export function createAutonomy(deps: AutonomyDeps): Autonomy {
  const now = deps.now ?? (() => new Date());
  const paths = () => autonomyPaths(deps.agentDir);
  let cfg: AutonomyConfig = structuredClone(DEFAULT_AUTONOMY);
  let rt: RuntimeAutonomy = { owned: false };
  const sessionStart = now().getTime();
  /** Workflow runs this session saw start, still active. */
  const tracked = new Set<string>();
  const settled = new Set<string>();
  /** The failed cycles of the current streak, for the pause ticket. */
  const failures: string[] = [];
  let spendCache: { at: number; value: number } | undefined;
  /** Ticket id -> title for /luuna-today, looked up once per ticket. */
  const titleCache = new Map<string, string>();

  const readState = (): State => {
    try {
      const j = obj(JSON.parse(readFileSync(paths().state, "utf8")));
      return { paused: j.paused ? (j.paused as State["paused"]) : undefined, streak: typeof j.streak === "number" ? j.streak : 0 };
    } catch {
      return { streak: 0 };
    }
  };
  const writeState = (s: State) => {
    try {
      mkdirSync(paths().dir, { recursive: true });
      writeFileSync(paths().state, JSON.stringify(s, null, 2));
    } catch {
      /* best effort */
    }
  };

  const effective = (): AutonomyLevel => {
    const p = deps.project();
    const per = p ? cfg.projects[p] : undefined;
    return per ? lowerLevel(per, cfg.level) : cfg.level;
  };

  async function runList(signal?: AbortSignal): Promise<RunRow[] | undefined> {
    const c = deps.client();
    if (!c) return undefined;
    const r = await c.run(["run", "list", "--json"], { signal, timeoutMs: 15_000 }).catch(() => undefined);
    if (!r?.ok) return undefined;
    const p = deps.project();
    const rows = runRows(r.json).filter((x) => !p || !x.project || x.project === p);
    // A hands-off run stays `reviewed` after opening its PR: count it as published, with its PR.
    await Promise.all(rows.filter((x) => mayHavePr(x.state)).map(async (x) => {
      const pub = await openPublication(c, x.id, now().getTime(), signal).catch(() => undefined);
      if (pub) {
        x.state = "published";
        x.prUrl ??= pub.prUrl;
      }
    }));
    return rows;
  }

  async function spendToday(rows: RunRow[], signal?: AbortSignal): Promise<{ total: number; perRun: Map<string, number> }> {
    const c = deps.client();
    const perRun = new Map<string, number>();
    if (!c) return { total: 0, perRun };
    const today = rows.filter((r) => sameDay(r.createdAt, now())).slice(0, 50);
    // `run show` carries no usage (real shape, 2026-12-06). Scoutings report usage.cost_usd through
    // `lu scouting <id>`; workflows through `lu run candidate <id>` (usage.cost_usd_micros); baselines
    // run local checks and cost nothing.
    const ask = async (args: string[]) => {
      const s = await c.run(args, { signal, timeoutMs: 10_000 }).catch(() => undefined);
      return s?.ok ? costOf(s.json) : 0;
    };
    await Promise.all(today.map(async (r) => {
      let cost = costOf(r.raw);
      if (!cost && /scout/i.test(r.kind ?? r.id)) cost = await ask(["scouting", r.id, "--json"]);
      if (!cost && /workflow|implement/i.test(r.kind ?? "")) cost = await ask(["run", "candidate", r.id, "--json"]);
      if (!cost) cost = await ask(["run", "show", r.id, "--json"]);
      perRun.set(r.id, cost);
    }));
    return { total: [...perRun.values()].reduce((a, b) => a + b, 0), perRun };
  }

  async function ticketOf(args: readonly string[], signal?: AbortSignal): Promise<string | undefined> {
    const verb = verbKey(args);
    const pos = positionals(args).slice(verb.split(" ").length);
    if (verb === "scout") return pos[0];
    if (verb === "plan approve" || verb === "approve-policy") {
      const plan = pos[0];
      const c = deps.client();
      if (!plan || !c) return undefined;
      const s = await c.run(["plan", "show", plan, "--json"], { signal, timeoutMs: 10_000 }).catch(() => undefined);
      const j = obj(s?.json);
      return str(j.ticket_id ?? obj(j.plan).ticket_id ?? obj(j.metadata).ticket_id);
    }
    return undefined;
  }

  const api: Autonomy = {
    async load(result, ctx) {
      cfg = structuredClone(result.autonomy ?? DEFAULT_AUTONOMY);
      logChanges(result, paths(), now());
      rt = await detectRuntimeAutonomy(deps.bin(), ctx.cwd).catch(() => ({ owned: false }));
      if (rt.owned && rt.config) cfg = { ...cfg, ...rt.config };
    },
    config: () => cfg,
    level: effective,
    runtimeOwned: () => rt.owned,
    paused: () =>
      rt.owned && rt.paused ? { reason: "paused in the runtime (lu autonomy)", at: "runtime", by: "runtime" }
      : readState().paused ?? (cfg.paused ? { reason: "paused: true in luuna.json", at: "settings", by: "owner" } : undefined),
    streak: () => readState().streak,

    async gate(args, ctx) {
      if (!isWriteVerb(args)) return { ok: true };
      const st = readState();
      const facts: GateFacts = { level: effective(), caps: cfg, paused: api.paused(), streak: st.streak, runtimeOwned: rt.owned, enabled: cfg.enabled };
      // Cheap refusals first; only a verb that starts work reads the runs.
      const quick = decide(args, facts);
      if ("refuse" in quick || !STARTS.has(verbKey(args))) return quick;
      const rows = await runList(ctx.signal);
      if (rows) {
        facts.executing = rows.filter((r) => isExecutingState(r.state)).length;
        const ticket = await ticketOf(args, ctx.signal);
        if (ticket) {
          facts.ticket = ticket;
          facts.attempts = rows.filter((r) => r.ticket === ticket && (r.kind ?? "workflow") === "workflow").length;
        }
        if (cfg.daily_spend_cap !== null) {
          const t = now().getTime();
          if (!spendCache || t - spendCache.at > 30_000) spendCache = { at: t, value: (await spendToday(rows, ctx.signal)).total };
          facts.spendToday = spendCache.value;
        }
      }
      return decide(args, facts);
    },

    async pause(ctx, opts) {
      const reason = opts.reason ?? "paused by the owner (/luuna-pause)";
      const at = now().toISOString();
      const bin = deps.bin();
      const lines: string[] = [];
      if (rt.owned && bin) {
        const r = await exec(bin, ["autonomy", "pause", ...(opts.cancelRunning ? ["--cancel-running"] : [])], ctx.cwd, 30_000);
        lines.push(r.code === 0 ? "Paused in the runtime (lu autonomy pause)." : `lu autonomy pause failed (exit ${r.code}); a local pause is set as well.`);
        if (r.code === 0) {
          rt.paused = true;
          writeState({ ...readState(), paused: { reason, at, by: opts.by ?? "owner" } });
          return lines.join("\n");
        }
      }
      writeState({ ...readState(), paused: { reason, at, by: opts.by ?? "owner" } });
      lines.push("Autonomy paused: lu_runtime refuses every write until /luuna-resume.");
      if (opts.cancelRunning) {
        const c = deps.client();
        const rows = (await runList(ctx.signal)) ?? [];
        const live = rows.filter((r) => isExecutingState(r.state));
        for (const r of live) {
          // A person typed /luuna-pause --cancel-running: this is the owner's cancel, not the model's.
          const x = await c?.run(["run", "cancel", r.id, "--json"], { signal: ctx.signal, timeoutMs: 30_000 }).catch(() => undefined);
          lines.push(x?.ok ? `cancelled ${shortId(r.id)}` : `could not cancel ${shortId(r.id)}: ${(x?.stderr || x?.stdout || "no runtime").trim().slice(0, 200)}`);
        }
        if (!live.length) lines.push("No executing runs to cancel.");
      }
      return lines.join("\n");
    },

    async resume(ctx) {
      const bin = deps.bin();
      const lines: string[] = [];
      if (rt.owned && bin) {
        const r = await exec(bin, ["autonomy", "resume"], ctx.cwd, 30_000);
        lines.push(r.code === 0 ? "Resumed in the runtime (lu autonomy resume)." : `lu autonomy resume failed (exit ${r.code}).`);
        if (r.code === 0) rt.paused = false;
      }
      writeState({ streak: 0 });
      lines.push(`Autonomy resumed at level "${effective()}"; the failure streak is reset.`);
      return lines.join("\n");
    },

    async recordCycle(run, state, ctx, why) {
      if (settled.has(run)) return;
      settled.add(run);
      const st = readState();
      if (!FAILED.test(state)) {
        if (st.streak) writeState({ ...st, streak: 0 });
        failures.length = 0;
        return;
      }
      failures.push(`run ${shortId(run)} ${state}${why ? `: ${why}` : ""}`);
      const streak = st.streak + 1;
      writeState({ ...st, streak });
      if (streak < FAILED_CYCLES_BEFORE_PAUSE || st.paused) return;
      const reason = `${streak} failed cycles in a row (last: run ${shortId(run)} ${state})`;
      writeState({ streak, paused: { reason, at: now().toISOString(), by: "autonomy" } });
      let ticket: string | undefined;
      try {
        ticket = await deps.fileTicket?.({
          title: `Autonomy paused itself after ${streak} failed cycles`,
          output: `${reason}. Autonomy pauses after ${FAILED_CYCLES_BEFORE_PAUSE} failed cycles (ADR 0106). Resume with /luuna-resume after looking at the runs.\nFailed cycles:\n${failures.slice(-FAILED_CYCLES_BEFORE_PAUSE).join("\n")}`,
          // The caller relabels to dogfood,runtime when the failures are the runtime's.
          labels: ["dogfood", "pi-extension"],
        }, ctx);
      } catch {
        ticket = undefined;
      }
      api.notify(ctx, `Luuna paused itself: ${reason}.${ticket ? ` Filed ${ticket}.` : ""} Look at the runs, then /luuna-resume.`, "warning");
    },

    observe(active, ctx) {
      const ids = new Set(active.map((r) => r.id));
      for (const r of active) {
        const t = r.createdAt ? new Date(r.createdAt).getTime() : NaN;
        if (r.kind === "workflow" && !(t < sessionStart)) tracked.add(r.id);
      }
      for (const id of [...tracked]) {
        if (ids.has(id)) continue;
        tracked.delete(id);
        const c = deps.client();
        void c?.run(["run", "show", id, "--json"], { timeoutMs: 10_000 }).then((s) => {
          const j = obj(s?.json);
          const state = String(j.state ?? j.status ?? "");
          const why = str(j.stop_reason ?? j.reason ?? obj(j.metadata).stop_reason);
          if (state && !isActiveState(state)) return api.recordCycle(id, state, ctx, why);
        }).catch(() => {});
      }
    },

    note(kind, subject, detail) {
      append(paths(), paths().ledger, { at: now().toISOString(), kind, subject, ...(detail ? { detail } : {}) });
    },

    notify(ctx, text, level) {
      if (inQuietHours(cfg.quiet_hours, now())) {
        append(paths(), paths().queue, { at: now().toISOString(), level, text });
        return;
      }
      if (ctx.hasUI) ctx.ui.notify(text, level);
    },

    async todayData(ctx) {
      const t = now();
      const rows = (await runList(ctx.signal)) ?? [];
      const todays = rows.filter((r) => sameDay(r.createdAt, t)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const { total, perRun } = await spendToday(rows, ctx.signal);
      const ledger = readJsonl(paths().ledger).filter((r) => sameDay(r.at, t));
      const allLedger = readJsonl(paths().ledger);
      const queued = readJsonl(paths().queue).filter((r) => sameDay(r.at, t));
      const log = readJsonl(paths().log).filter((r) => sameDay(r.at, t));
      const st = readState();
      const p = api.paused();
      const toRun = (r: RunRow) => ({
        id: r.id, kind: r.kind, state: r.state, ticket: r.ticket, plan: r.plan, project: r.project, createdAt: r.createdAt, prUrl: r.prUrl,
        stopReason: str(r.raw.stop_reason ?? obj(r.raw.metadata).stop_reason ?? r.raw.reason), cost: perRun.get(r.id),
      });
      const refusedPlans: Record<string, string> = {};
      for (const r of allLedger) if (r.kind === "refused" && typeof r.subject === "string") refusedPlans[r.subject] = String(r.detail ?? "policy refused");
      // Whether the project has an approval policy decides what a waiting plan needs.
      let hasPolicy: boolean | undefined;
      const project = deps.project();
      if (rows.some((r) => /^plan_ready$/i.test(r.state))) {
        const pr = await deps.client()?.run(["approval-policy", ...(project ? [project] : []), "--json"], { signal: ctx.signal, timeoutMs: 10_000 }).catch(() => undefined);
        if (pr?.ok) hasPolicy = Boolean(obj(pr.json).policy);
      }
      const tickets = [...new Set([...todays, ...rows.filter((r) => isActiveState(r.state))].map((r) => r.ticket).filter((x): x is string => !!x))].slice(0, 12);
      const titles: Record<string, string> = {};
      await Promise.all(tickets.map(async (id) => {
        if (titleCache.has(id)) return void (titles[id] = titleCache.get(id)!);
        const r = await deps.client()?.run(["tickets", "show", id, "--json"], { signal: ctx.signal, timeoutMs: 10_000 }).catch(() => undefined);
        const title = str(obj(r?.json).title);
        if (title) titleCache.set(id, (titles[id] = title));
      }));
      const sentinel = (await Promise.resolve(deps.sentinelToday?.(ctx)).catch(() => undefined)) ?? [];
      const coach = await Promise.resolve(deps.coachDigest?.(ctx)).catch(() => undefined);
      return {
        at: t.toISOString(),
        level: effective(),
        runtimeOwned: rt.owned,
        paused: p ? p.reason : undefined,
        streak: st.streak,
        maxStreak: FAILED_CYCLES_BEFORE_PAUSE,
        spend: total,
        cap: cfg.daily_spend_cap,
        runs: todays.map(toRun),
        all: rows.map(toRun),
        approvals: ledger.filter((r) => r.kind === "policy" || r.kind === "delegated").map((r) => ({ kind: String(r.kind), subject: String(r.subject), ...(r.detail ? { detail: String(r.detail) } : {}) })),
        refusedPlans,
        hasPolicy,
        approver: deps.approver?.(),
        titles,
        sentinel,
        coach,
        queued: queued.map((r) => String(r.text)),
        changes: log.map((r) => `${String(r.at).slice(11, 16)} ${r.field}: ${JSON.stringify(r.from)} -> ${JSON.stringify(r.to)} (${r.who})`),
      };
    },

    async today(ctx) {
      return cardText(todayCard(await api.todayData(ctx)));
    },
  };
  return api;
}

// ---------------------------------------------------------------- commands

export const TODAY_ENTRY = "luuna-today";

/** /luuna-pause, /luuna-resume and /luuna-today. Typed by the owner; never offered to the model as tools. */
export function registerAutonomyCommands(pi: ExtensionAPI, a: () => Autonomy | undefined): void {
  pi.registerEntryRenderer?.<TodayData>(TODAY_ENTRY, (entry, _opts, theme) => new Frame(todayCard(entry.data!, theme), theme));
  const tell = (ctx: ExtensionContext, text: string, level: "info" | "warning" | "error" = "info") =>
    ctx.hasUI ? ctx.ui.notify(text, level) : void process.stderr.write(`luuna: ${text}\n`);
  pi.registerCommand("luuna-pause", {
    description: "Kill switch: pause Luuna autonomy (--cancel-running also cancels executing runs)",
    handler: async (args, ctx) => {
      const x = a();
      if (!x) return tell(ctx, "Luuna autonomy is not loaded in this session.", "warning");
      tell(ctx, await x.pause(ctx, { cancelRunning: /--cancel-running/.test(String(args ?? "")) }), "warning");
    },
  });
  pi.registerCommand("luuna-resume", {
    description: "Resume Luuna autonomy after /luuna-pause or a self-pause",
    handler: async (_args, ctx) => {
      const x = a();
      if (!x) return tell(ctx, "Luuna autonomy is not loaded in this session.", "warning");
      tell(ctx, await x.resume(ctx));
    },
  });
  pi.registerCommand("luuna-today", {
    description: "Today's Luuna runs, PRs, approvals, what waits on you, spend and autonomy changes",
    handler: async (_args, ctx) => {
      const x = a();
      if (!x) return tell(ctx, "Luuna autonomy is not loaded in this session.", "warning");
      const data = await x.todayData(ctx);
      // In the TUI a framed, colored card in the transcript (TUI-only entry, never sent to the model);
      // elsewhere the same card as plain lines.
      if (ctx.mode === "tui" && pi.appendEntry) pi.appendEntry<TodayData>(TODAY_ENTRY, data);
      else tell(ctx, cardText(todayCard(data)).join("\n"));
    },
  });
}

/** Exposed for the levels table in docs and tests. */
export { LEVELS };

/** autonomyGate(args, ctx) bound to one controller: what lu_runtime calls before every verb. */
export function autonomyGate(a: Autonomy) {
  return (args: string[], ctx: Pick<ExtensionContext, "cwd" | "signal">): Promise<GateResult> => a.gate(args, ctx);
}

// ---------------------------------------------------------------- orchestrator skill

/** The context budget for the orchestrator section, in characters. */
export const ORCHESTRATOR_BUDGET = 8000;

/** The Luuna repository recorded in ~/.config/luuna/runtime.json ("repository"). */
export function luunaRepository(home = process.env.HOME ?? ""): string | undefined {
  try {
    const j = obj(JSON.parse(readFileSync(join(home, ".config", "luuna", "runtime.json"), "utf8")));
    return str(j.repository)?.replace(/^~(?=\/|$)/, home);
  } catch {
    return undefined;
  }
}

/** Pure: keep text under budget; when longer, keep headings and each section's first lines. */
export function summarise(text: string, budget = ORCHESTRATOR_BUDGET): string {
  if (text.length <= budget) return text;
  const out: string[] = [];
  let kept = 0;
  let inSection = 0;
  for (const line of text.split("\n")) {
    const heading = /^#{1,4} /.test(line) || /^---$/.test(line) || /^(name|description):/.test(line);
    if (heading) inSection = 0;
    else inSection++;
    if (!heading && (inSection > 3 || !line.trim())) continue;
    if (kept + line.length + 1 > budget - 120) break;
    out.push(line);
    kept += line.length + 1;
  }
  out.push("", "(summarised to fit the context budget; full text: lu prompts skill read luuna-orchestrator SKILL.md)");
  return out.join("\n");
}

/**
 * The orchestrator context section: the luuna-orchestrator skill from Luuna's prompt store (read in
 * the Luuna repository) plus `lu memory prime orchestrator` in the current repository.
 */
export async function loadOrchestrator(luBin: string, root: string, opts: { home?: string; budget?: number } = {}): Promise<{ text?: string; problem?: string }> {
  const repo = luunaRepository(opts.home);
  if (!repo) return { problem: "no \"repository\" in ~/.config/luuna/runtime.json, so the luuna-orchestrator skill cannot be read" };
  const skill = await exec(luBin, ["prompts", "skill", "read", "luuna-orchestrator", "SKILL.md"], repo, 15_000);
  if (skill.code !== 0 || !skill.stdout.trim()) return { problem: `lu prompts skill read luuna-orchestrator SKILL.md failed in ${repo} (exit ${skill.code})` };
  const memory = await exec(luBin, ["memory", "prime", "orchestrator"], root, 15_000);
  const budget = opts.budget ?? ORCHESTRATOR_BUDGET;
  const mem = memory.code === 0 && memory.stdout.trim() ? summarise(memory.stdout.trim(), Math.floor(budget / 4)) : "";
  const body = summarise(skill.stdout.trim(), budget - mem.length - 200);
  return { text: ["Luuna orchestrator (skill luuna-orchestrator, from Luuna's prompt store):", body, ...(mem ? ["", "Orchestrator memory (lu memory prime orchestrator):", mem] : [])].join("\n") };
}
