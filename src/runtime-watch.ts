/**
 * Background run watcher for runtime mode (docs/runtime-mode.md, part C).
 *
 * createRunWatcher() makes no timers. start(pi, ctx) (from session_start) polls `lu run list --json`
 * every intervalMs and `lu health --json` every HEALTH_EVERY polls, shows a widget with one line per
 * active run of this project and a status line, and when a run leaves an active state it notifies,
 * appends a "luuna-run" result card, and (only with wakeAgent) sends the agent a follow-up message.
 * stop() (from session_shutdown) clears the timer and aborts the in-flight poll. start after start,
 * or start after stop, is safe: the previous loop is stopped first.
 *
 * enqueue(fn) runs fn once fewer than MAX_ACTIVE runs are active, so the extension queues a fifth
 * run instead of letting the runtime refuse it.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { ICON, Lines, type Th, bullets, clip, columns, money, plainTheme, relTime, stateLook, waitingFor } from "./render.ts";
import type { RuntimeClient } from "./runtime-client.ts";
import type { LuunaHost } from "./host.ts";
import { loadSettings } from "./settings.ts";
import { mayHavePr, openPublication, publicationOf } from "./publication.ts";
import { isActiveState, isExecutingState, isWaitingState, shortId } from "./run-states.ts";

export { isActiveState, isExecutingState, isWaitingState, shortId };
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export const RUN_ENTRY_TYPE = "luuna-run";
export const WATCH_KEY = "luuna-runs";
/** The runtime's run limit (approximate: it counts runs with a live executing task). */
export const MAX_ACTIVE = 4;
const HEALTH_EVERY = 6;

export interface WatchedRun {
  id: string;
  kind: string;
  state: string;
  project?: string;
  createdAt?: string;
  stopReason?: string;
  ticket?: string;
  plan?: string;
  cost?: number;
  /** The open PR of a run the runtime still lists as reviewed (src/publication.ts). */
  prUrl?: string;
}

export interface RunResultCard {
  id: string;
  kind: string;
  state: string;
  outcome: "success" | "failure" | "cancelled";
  prUrl?: string;
  stopReason?: string;
  /** The ticket's title, when the watcher knew it. */
  title?: string;
  /** "approved by delegation (agent:<name> for <approver>)" when this session approved the run's plan by delegation. */
  delegation?: string;
  at: number;
}

export interface RunWatcherDeps {
  client: () => RuntimeClient | undefined;
  project: () => string | undefined;
  settings: () => { intervalMs: number; wakeAgent: boolean };
  now?: () => number;
  /**
   * Called (with the watcher's ctx) when the executing/waiting counts change. The host owns the one
   * footer status line and redraws it from active()/executing(); the watcher sets no status of its
   * own, so the counts are never shown twice ("· 0 executing · 0 ready 0 executing ·").
   */
  onChange?: (ctx: ExtensionContext) => void;
  /**
   * Runtime events the watcher infers from `lu run list` (it does not stream events): run.state_changed,
   * run.needs_human (payload.labels ["needs-human"]), run.completed, run.cancelled, run.failed and
   * workflow.hands_off_stopped (payload.reason). index.ts forwards them to the sentinel.
   */
  onEvent?: (ev: RuntimeWatchEvent) => void;
  /** Where notifications go: autonomy's notify (quiet hours queue them for /luuna-today); default ctx.ui.notify. */
  notify?: (ctx: ExtensionContext, text: string, level: "info" | "warning" | "error") => void;
}

export interface RuntimeWatchEvent {
  runId: string;
  kind: string;
  payload: { state: string; kind: string; ticket?: string; from?: string; reason?: string; labels?: string[] };
}

export interface RunWatcher {
  start(pi: ExtensionAPI, ctx: ExtensionContext): void;
  stop(): void;
  /** Poll once now (also used by tests). */
  poll(): Promise<void>;
  /** Runs this watcher currently sees as active. */
  active(): WatchedRun[];
  /** Runs this watcher sees executing (live worker); waiting runs are excluded. */
  executing(): WatchedRun[];
  /** Run fn when fewer than MAX_ACTIVE runs are executing. */
  enqueue<T>(fn: () => Promise<T>): Promise<T>;
  health(): { status?: string; build?: string; error?: string };
  /** Remember that a plan was approved by delegation, so its run's result card says so. */
  noteDelegation(plan: string, note: string): void;
}

const SUCCESS = new Set(["succeeded", "success", "completed", "complete", "done", "published", "merged"]);
const CANCELLED = new Set(["cancelled", "canceled", "aborted", "stopped", "abandoned"]);

/** Active states where the run waits on a person (approval, policy refusal). */
const NEEDS_PERSON = /approval|awaiting|needs_|waiting_for_human|policy_refused|paused/i;

export function needsPerson(state: string): boolean {
  return NEEDS_PERSON.test(state);
}


export function outcomeOf(state: string): RunResultCard["outcome"] {
  const s = state.toLowerCase();
  if (SUCCESS.has(s)) return "success";
  if (CANCELLED.has(s)) return "cancelled";
  return "failure";
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Runs from `lu run list --json`: an array, or {runs: [...]}. Tolerant of field names. */
export function parseRuns(json: unknown): WatchedRun[] {
  const list = Array.isArray(json) ? json : Array.isArray((json as any)?.runs) ? (json as any).runs : [];
  const out: WatchedRun[] = [];
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const id = str(r.id) ?? str(r.run_id);
    const state = str(r.state) ?? str(r.status);
    if (!id || !state) continue;
    // Real shape: {id, project_id, state, revision, metadata: {kind, ticket_id?, plan_id?}, created_at, updated_at}.
    const m = r.metadata && typeof r.metadata === "object" ? r.metadata : {};
    const cost = [m.cost_usd, r.cost_usd, m.cost, r.cost].find((v) => typeof v === "number");
    out.push({
      id,
      state,
      kind: str(m.kind) ?? str(r.kind) ?? str(r.run_kind) ?? "run",
      project: str(r.project_id) ?? str(r.project) ?? str(m.project_id),
      createdAt: str(r.created_at) ?? str(r.started_at),
      stopReason: str(r.stop_reason) ?? str(m.stop_reason) ?? str(r.reason) ?? str(r.error),
      ticket: str(m.ticket_id) ?? str(r.ticket_id),
      plan: str(m.plan_id) ?? str(r.plan_id),
      cost,
    });
  }
  return out;
}


/** Ticket id -> title, filled by the watcher (`lu tickets show <id> --json`). */
export type Titles = ReadonlyMap<string, string>;

/** The ticket's title when known, else its short id. */
export function ticketLabel(ticket: string | undefined, titles?: Titles, max = 48): string {
  if (!ticket) return "";
  const title = titles?.get(ticket);
  return title ? clip(title, max) : `ticket ${shortId(ticket)}`;
}

/** One run as cells: icon, short id, kind, ticket title, state (or what it waits for), age, cost. */
export function runCells(r: WatchedRun, now: number, th: Th = plainTheme, titles?: Titles, titleMax = 48): string[] {
  const look = stateLook(r.state);
  const waiting = isWaitingState(r.state);
  const fade = (c: string, x: string) => th.fg(waiting ? "dim" : c, x);
  return [
    th.fg(look.color, look.icon),
    fade("text", shortId(r.id)),
    fade("muted", r.kind),
    fade("text", ticketLabel(r.ticket, titles, titleMax) || "-"),
    th.fg(waiting ? "muted" : look.color, waiting ? waitingFor(r.state) : look.label),
    th.fg("dim", relTime(r.createdAt, now)),
    th.fg("dim", money(r.cost)),
  ];
}

/** One plain line (the RPC widget, tests): "◐  7ab93004  workflow  Fix the bug  validating  3m". */
export function runLine(now: number, titles?: Titles) {
  return (r: WatchedRun) => runCells(r, now, plainTheme, titles).filter(Boolean).join("  ");
}

/** Executing runs first, then waiting ones, then finished; newest first within each group. */
export function byExecuting(runs: WatchedRun[]): WatchedRun[] {
  const t = (r: WatchedRun) => Date.parse(r.createdAt ?? "") || 0;
  const rank = (r: WatchedRun) => (isExecutingState(r.state) ? 0 : isActiveState(r.state) ? 1 : 2);
  return [...runs].sort((a, b) => rank(a) - rank(b) || t(b) - t(a));
}

export function statusText(runs: WatchedRun[]): string | undefined {
  if (!runs.length) return undefined;
  const exec = runs.filter((r) => isExecutingState(r.state));
  const waiting = runs.filter((r) => isWaitingState(r.state));
  const states = [...new Set(exec.map((r) => r.state))].join(", ");
  return `${exec.length} executing${states ? ` (${states})` : ""} · ${waiting.length} waiting`;
}

/** The counts header: "◆ luuna · ◐ 1 executing · ◌ 2 waiting". */
export function countsLine(runs: WatchedRun[], th: Th = plainTheme): string {
  const exec = runs.filter((r) => isExecutingState(r.state)).length;
  const waiting = runs.filter((r) => isWaitingState(r.state)).length;
  const parts = [
    exec ? th.fg("accent", `${ICON.executing} ${exec} executing`) : "",
    waiting ? th.fg("muted", `${ICON.waiting} ${waiting} waiting`) : "",
  ].filter(Boolean);
  return `${th.fg("accent", ICON.brand)} ${th.bold("luuna")} ${th.fg("dim", ICON.dot)} ${parts.join(th.fg("dim", ` ${ICON.dot} `))}`;
}

/** Widget lines: a counts header, then executing runs, then waiting ones (dimmed), at most `max` rows. */
export function widgetLines(runs: WatchedRun[], now: number, th: Th = plainTheme, titles?: Titles, max = 5, width = Infinity): string[] | undefined {
  const exec = byExecuting(runs.filter((r) => isExecutingState(r.state)));
  const waiting = byExecuting(runs.filter((r) => isWaitingState(r.state)));
  const all = [...exec, ...waiting];
  if (!all.length) return undefined;
  const shown = all.slice(0, max);
  // The title column is the flexible one: measure the row without it, and give the title what is left,
  // so the state ("plan ready, needs approval") always shows and only the title is cut.
  // Too narrow even then: drop the kind column before the state would be cut.
  let titleMax = 48;
  let dropKind = false;
  const rowCells = (r: WatchedRun, t: Th, max: number) => {
    const c = runCells(r, now, t, titles, max);
    return dropKind ? [c[0]!, c[1]!, ...c.slice(3)] : c;
  };
  if (Number.isFinite(width)) {
    const fit = () => width - 2 - (Math.max(...columns(shown.map((r) => rowCells(r, plainTheme, 1))).map((l) => l.length)) - 1);
    if (fit() < 10) dropKind = true;
    titleMax = Math.max(6, Math.min(48, fit()));
  }
  const lines = [countsLine(all, th), ...columns(shown.map((r) => rowCells(r, th, titleMax))).map((l) => `  ${l}`)];
  if (all.length > max) lines.push(th.fg("dim", `  +${all.length - max} more · /luuna-runs`));
  return lines;
}

/** The result card (plain): "✓ run 7ab93004 · workflow · published", the ticket, the PR, the reason, the audit. */
export function cardLines(card: RunResultCard, th: Th = plainTheme): string[] {
  const look = stateLook(card.outcome === "success" ? card.state : card.outcome === "cancelled" ? "cancelled" : "failed");
  const lines = [
    `${th.fg(look.color, look.icon)} ${th.bold(`run ${shortId(card.id)}`)} ${th.fg("dim", ICON.dot)} ${th.fg("muted", card.kind)} ${th.fg("dim", ICON.dot)} ${th.fg(look.color, card.state.replace(/_/g, " "))}`,
  ];
  if (card.title) lines.push(`  ${th.fg("text", clip(card.title, 90))}`);
  if (card.prUrl) lines.push(`  ${th.fg("success", ICON.pr)} ${th.fg("accent", card.prUrl)} ${th.fg("dim", "(merge is yours)")}`);
  if (card.stopReason) for (const b of bullets(card.stopReason, 3, 90)) lines.push(`  ${th.fg("dim", b)}`);
  if (card.delegation) lines.push(`  ${th.fg("warning", `${ICON.warn} plan ${card.delegation}`)}`);
  lines.push(`  ${th.fg("muted", "audit:")} ${th.fg("accent", `lu run audit ${shortId(card.id)}`)}`);
  return lines;
}

function prUrlOf(json: unknown): string | undefined {
  const j = json as any;
  return str(j?.pr_url) ?? str(j?.url) ?? str(j?.pull_request?.url) ?? str(j?.publication?.pr_url) ?? str(j?.publication?.url);
}

export function createRunWatcher(deps: RunWatcherDeps): RunWatcher {
  const now = deps.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: AbortController | undefined;
  let pi: ExtensionAPI | undefined;
  let ctx: ExtensionContext | undefined;
  let generation = 0;
  let polls = 0;
  let known = new Map<string, WatchedRun>();
  let seeded = false;
  let healthInfo: { status?: string; build?: string; error?: string } = {};
  let waiters: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
  /** plan id -> delegation note; kept across stop() so a later session's card still says it. */
  const delegations = new Map<string, string>();
  let polling: Promise<void> | undefined;
  /** enqueue()d functions currently running (their run may not be listed yet). */
  let reserved = 0;
  /** Runs already announced as needing a person. */
  let flagged = new Set<string>();
  /** Ticket titles, looked up once per ticket (kept across stop(): titles rarely change). */
  const titles = new Map<string, string>();
  const asked = new Set<string>();

  async function lookupTitles(runs: WatchedRun[], signal?: AbortSignal) {
    const client = deps.client();
    if (!client) return;
    const missing = [...new Set(runs.map((r) => r.ticket).filter((x): x is string => !!x && !asked.has(x)))].slice(0, 4);
    for (const id of missing) {
      asked.add(id);
      try {
        const r = await client.run(["tickets", "show", id, "--json"], { signal, timeoutMs: 10_000 });
        const j = r.json as any;
        const title = str(j?.title) ?? str(j?.ticket?.title);
        if (r.ok && title) titles.set(id, title);
      } catch {
        asked.delete(id);
      }
    }
  }

  const activeRuns = () => [...known.values()];
  /** The counts last reported through onChange; reset on stop(). */
  let lastCounts: string | undefined;
  const executingRuns = () => activeRuns().filter((r) => isExecutingState(r.state));

  /** UI calls on a ctx that Pi has replaced (reload, session switch; Pi >= 0.69 throws) stop the watcher. */
  function ui(fn: (c: ExtensionContext) => void) {
    const c = ctx;
    if (!c?.hasUI) return;
    try {
      fn(c);
    } catch {
      watcher.stop();
    }
  }

  /** Forward an inferred runtime event; a throwing listener never stops the watcher. */
  function emit(ev: RuntimeWatchEvent) {
    try {
      deps.onEvent?.(ev);
    } catch {
      /* best effort */
    }
  }

  function render() {
    ui((c) => {
    const runs = activeRuns();
    const t = now();
    if (c.mode === "tui" && widgetLines(runs, t)) c.ui.setWidget(WATCH_KEY, (_tui, theme) => ({ render: (w: number) => new Lines(widgetLines(runs, t, theme, titles, 5, w) ?? []).render(w), invalidate() {} }));
    else c.ui.setWidget(WATCH_KEY, widgetLines(runs, t, plainTheme, titles));
    const counts = statusText(runs) ?? "";
    if (counts !== lastCounts) {
      lastCounts = counts;
      deps.onChange?.(c);
    }
    });
  }

  function release() {
    // Release at most as many waiters as there are free slots; each re-checks after its run starts.
    let free = MAX_ACTIVE - executingRuns().length - reserved;
    while (waiters.length && free-- > 0) waiters.shift()!.resolve();
  }

  async function settle(run: WatchedRun, finalState: string, stopReason: string | undefined, gen: number) {
    const client = deps.client();
    const outcome = outcomeOf(finalState);
    let prUrl: string | undefined;
    if (client && finalState.toLowerCase() === "published") {
      try {
        const r = await client.run(["publication", run.id, "--json"], { signal: abort?.signal, timeoutMs: 20_000 });
        if (r.ok) prUrl = prUrlOf(r.json) ?? publicationOf(r.json)?.prUrl;
      } catch {
        /* card without PR url */
      }
    }
    prUrl ??= run.prUrl ?? known.get(run.id)?.prUrl;
    if (gen !== generation || !pi) return;
    const delegation = run.plan ? delegations.get(run.plan) : undefined;
    const card: RunResultCard = { id: run.id, kind: run.kind, state: finalState, outcome, prUrl, stopReason, ...(delegation ? { delegation } : {}), at: now() };
    const level = outcome === "success" ? "info" : outcome === "cancelled" ? "warning" : "error";
    const base = { state: finalState, kind: run.kind, ...(run.ticket ? { ticket: run.ticket } : {}), ...(stopReason ? { reason: stopReason } : {}) };
    const handsOff = /hands.?off/i.test(`${finalState} ${stopReason ?? ""}`);
    emit({
      runId: run.id,
      kind: outcome === "success" ? "run.completed" : outcome === "cancelled" ? "run.cancelled" : handsOff ? "workflow.hands_off_stopped" : "run.failed",
      payload: outcome === "failure" ? { ...base, reason: stopReason ?? `${run.kind} run ended ${finalState}` } : base,
    });
    const summary = `Luuna run ${shortId(run.id)} (${run.kind}) ${finalState}${prUrl ? `: ${prUrl}` : ""}${stopReason ? ` (${stopReason})` : ""}${delegation ? `; plan ${delegation}` : ""}`;
    if (run.ticket && titles.has(run.ticket)) card.title = titles.get(run.ticket);
    ui((c) => (deps.notify ? deps.notify(c, cardLines(card).join("\n"), level) : c.ui.notify(cardLines(card).join("\n"), level)));
    if (gen !== generation || !pi) return;
    pi.appendEntry<RunResultCard>(RUN_ENTRY_TYPE, card);
    if (deps.settings().wakeAgent) {
      pi.sendMessage(
        { customType: RUN_ENTRY_TYPE, content: `${summary}. Check it with lu_runtime run audit ${run.id}; file any pain point with lu_runtime {dogfood:{title, run: "${run.id}", output}}.`, display: true, details: card },
        { deliverAs: "followUp", triggerTurn: true },
      );
    }
  }

  async function pollOnce(): Promise<void> {
    const client = deps.client();
    if (!client || client.problem) return;
    const gen = generation;
    const signal = abort?.signal;
    if (polls++ % HEALTH_EVERY === 0) {
      try {
        const h = await client.health(signal);
        const before = healthInfo.build;
        healthInfo = "error" in h ? { ...healthInfo, error: h.error } : { status: h.status, build: h.build_identity };
        // The runtime was rebuilt and restarted under this session: say so once and redraw the footer.
        const after = healthInfo.build;
        if (before && after && before !== after && gen === generation) {
          const b8 = (x: string) => x.replace(/^sha256:/, "").slice(0, 8);
          const msg = `runtime restarted (new build): ${b8(before)} → ${b8(after)}`;
          ui((c) => {
            if (deps.notify) deps.notify(c, msg, "warning");
            else c.ui.notify(msg, "warning");
            deps.onChange?.(c);
          });
        }
      } catch (e) {
        healthInfo = { error: e instanceof Error ? e.message : String(e) };
      }
    }
    let res;
    try {
      res = await client.run(["run", "list", "--json"], { signal, timeoutMs: 20_000 });
    } catch {
      return;
    }
    if (gen !== generation || !res.ok) return;
    const project = deps.project();
    const runs = parseRuns(res.json).filter((r) => !project || !r.project || r.project === project);
    // A hands-off run stays `reviewed` after it opens its PR: one with an open publication is published.
    await Promise.all(runs.filter((r) => mayHavePr(r.state)).map(async (r) => {
      const pub = await openPublication(client, r.id, now(), signal).catch(() => undefined);
      if (pub) {
        r.state = "published";
        if (pub.prUrl) r.prUrl = pub.prUrl;
      }
    }));
    if (gen !== generation) return;
    const byId = new Map(runs.map((r) => [r.id, r]));
    const next = new Map<string, WatchedRun>();
    for (const r of runs) if (isActiveState(r.state)) next.set(r.id, r);
    const settled: Array<[WatchedRun, string, string | undefined]> = [];
    if (seeded) {
      for (const [id, old] of known) {
        if (next.has(id)) continue;
        const now = byId.get(id);
        // A run that vanished from the list is reported as finished with an unknown state.
        settled.push([old, now?.state ?? "finished", now?.stopReason]);
      }
    }
    for (const r of next.values()) {
      const before = known.get(r.id);
      if (seeded && before && before.state !== r.state) {
        emit({ runId: r.id, kind: "run.state_changed", payload: { state: r.state, from: before.state, kind: r.kind, ...(r.ticket ? { ticket: r.ticket } : {}) } });
      }
      if (needsPerson(r.state) && !flagged.has(r.id)) {
        flagged.add(r.id);
        emit({ runId: r.id, kind: "run.needs_human", payload: { state: r.state, kind: r.kind, labels: ["needs-human"], reason: `${r.kind} run waits on a person: ${r.state}`, ...(r.ticket ? { ticket: r.ticket } : {}) } });
        ui((c) => (deps.notify ?? ((x: ExtensionContext, m: string, l: "info" | "warning" | "error") => x.ui.notify(m, l)))(c, `${ICON.waiting} luuna run ${shortId(r.id)} · ${r.kind}${r.ticket ? ` · ${ticketLabel(r.ticket, titles)}` : ""}\n  needs you: ${waitingFor(r.state)}\n  next: lu run show ${shortId(r.id)}`, "warning"));
      }
    }
    known = next;
    seeded = true;
    render();
    const before = titles.size;
    await lookupTitles([...next.values()], signal);
    if (gen !== generation) return;
    if (titles.size !== before) render();
    release();
    for (const [run, state, reason] of settled) await settle(run, state, reason, gen);
  }

  function schedule(gen: number) {
    if (gen !== generation) return;
    timer = setTimeout(async () => {
      timer = undefined;
      polling = pollOnce().catch(() => {});
      await polling;
      schedule(gen);
    }, Math.max(1000, deps.settings().intervalMs));
    // The watcher must never keep the process (print mode, node --test) alive on its own.
    timer.unref?.();
  }

  const watcher: RunWatcher = {
    start(p, c) {
      watcher.stop();
      pi = p;
      ctx = c;
      abort = new AbortController();
      const gen = generation;
      polling = pollOnce().catch(() => {});
      void polling.then(() => schedule(gen));
    },
    stop() {
      generation++;
      if (timer) clearTimeout(timer);
      timer = undefined;
      abort?.abort();
      abort = undefined;
        const c = ctx;
      ctx = undefined;
      try {
        if (c?.hasUI) {
          c.ui.setWidget(WATCH_KEY, undefined);
          c.ui.setStatus(WATCH_KEY, undefined); // clears a status left by an older version
        }
      } catch {
        /* the ctx is already stale */
      }
      flagged = new Set();
      // Parked enqueue() callers would otherwise wait forever: the loop that releases them is gone.
      const parked = waiters;
      waiters = [];
      for (const w of parked) w.reject(new Error("The run watcher stopped (session ended or reloaded); the queued run was not started."));
      pi = undefined;
      ctx = undefined;
      known = new Map();
      lastCounts = undefined;
      seeded = false;
      polls = 0;
    },
    poll: () => pollOnce(),
    active: activeRuns,
    executing: executingRuns,
    health: () => healthInfo,
    noteDelegation: (plan, note) => void delegations.set(plan, note),
    async enqueue(fn) {
      while (executingRuns().length + reserved >= MAX_ACTIVE) {
        await new Promise<void>((resolve, reject) => waiters.push({ resolve, reject }));
      }
      reserved++;
      try {
        return await fn();
      } finally {
        reserved--;
      }
    },
  };
  return watcher;
}

/** Registers the "luuna-run" card renderer. Call once from the extension factory. */
export function registerRunEntryRenderer(pi: ExtensionAPI): void {
  pi.registerEntryRenderer<RunResultCard>(RUN_ENTRY_TYPE, (entry, _opts, theme) => {
    const card = entry.data;
    return new Lines(card ? cardLines(card, theme) : [theme.fg("dim", `${ICON.brand} luuna run (no data)`)]);
  });
  // The follow-up message the watcher sends the agent shows as the same card (its text stays the model's).
  pi.registerMessageRenderer<RunResultCard>(RUN_ENTRY_TYPE, (message, _opts, theme) => {
    const card = message.details;
    return new Lines(card ? cardLines(card, theme) : [theme.fg("dim", `${ICON.brand} luuna run`)]);
  });
}

/**
 * The main checkout of the git repository at cwd (realpath): the parent of the git common dir, so a
 * linked worktree resolves to its main checkout. Undefined outside git.
 */
export async function mainCheckout(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileP("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, timeout: 10_000 });
    const common = stdout.trim();
    if (!common) return undefined;
    return await realpath(dirname(common));
  } catch {
    return undefined;
  }
}

/** What the project lookup needs: only run() and its JSON. */
export interface ProjectLookupClient {
  run(args: string[], opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<{ json?: unknown }>;
}

const projectCache = new Map<string, Promise<string | undefined>>();

/** Forget cached project ids (session_start of a new session; tests). */
export function clearProjectCache(): void {
  projectCache.clear();
}

/**
 * This checkout's runtime project id: `lu projects --json` -> [{id, ...}], then for each
 * `lu project <id> --json` -> {project: {id}, repositories: [{local_path}]}; the project whose
 * repository local_path (realpath) is this checkout's main checkout. Cached per cwd until
 * clearProjectCache(). Undefined when nothing matches; callers then show every run.
 */
export function resolveProjectId(client: ProjectLookupClient, cwd: string, signal?: AbortSignal): Promise<string | undefined> {
  let hit = projectCache.get(cwd);
  if (!hit) {
    hit = lookupProject(client, cwd, signal);
    projectCache.set(cwd, hit);
    // Do not cache a failure: the runtime may come up later.
    void hit.then((id) => {
      if (!id) projectCache.delete(cwd);
    });
  }
  return hit;
}

async function lookupProject(client: ProjectLookupClient, cwd: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const root = await mainCheckout(cwd);
    if (!root) return undefined;
    const list = await client.run(["projects", "--json"], { signal, timeoutMs: 15_000 });
    const items: unknown[] = Array.isArray(list.json) ? list.json : Array.isArray((list.json as any)?.projects) ? (list.json as any).projects : [];
    const ids = items.map((x: any) => str(x?.id)).filter((x): x is string => !!x);
    for (const id of ids) {
      const r = await client.run(["project", id, "--json"], { signal, timeoutMs: 15_000 });
      const repos: any[] = Array.isArray((r.json as any)?.repositories) ? (r.json as any).repositories : [];
      for (const repo of repos) {
        const path = str(repo?.local_path);
        if (!path) continue;
        const real = await realpath(path).catch(() => path);
        if (real === root) return str((r.json as any)?.project?.id) ?? id;
      }
    }
  } catch {
    /* unknown */
  }
  return undefined;
}

/**
 * The extension's wiring (ext-mode): start(ctx) in session_start in runtime mode, stop() in
 * session_shutdown. The client, project and watch settings are read fresh on every start, and the
 * run state is rebuilt from the runtime, never carried over from a previous session.
 */
export function createRuntimeWatch(pi: ExtensionAPI, host: LuunaHost, onChange?: (ctx: ExtensionContext) => void, notify?: RunWatcherDeps["notify"], onEvent?: RunWatcherDeps["onEvent"]): { start(ctx: ExtensionContext): void; stop(): void; watcher: RunWatcher } {
  let project: string | undefined;
  // The defaults of src/settings.ts: wakeAgent is true with autonomy "full" (the default); loadSettings overrides.
  let settings = { intervalMs: 15_000, wakeAgent: true };
  let gen = 0;
  const watcher = createRunWatcher({ client: () => host.runtime?.(), project: () => project, settings: () => settings, onChange, notify, onEvent });
  return {
    watcher,
    start(ctx) {
      watcher.stop();
      const mine = ++gen;
      const client = host.runtime?.();
      if (!client) return;
      try {
        const w = loadSettings(ctx).settings.watch;
        if (w) settings = { intervalMs: w.intervalMs, wakeAgent: w.wakeAgent };
      } catch {
        /* defaults */
      }
      void resolveProjectId(client, ctx.cwd).then((id) => {
        if (mine !== gen) return;
        project = id;
        watcher.start(pi, ctx);
      });
    },
    stop() {
      gen++;
      watcher.stop();
    },
  };
}

export const RUNS_COMMAND = "luuna-runs";

/** The /luuna-runs text: this project's runs, executing first, then waiting, then finished; newest first within each. */
export function runsListing(runs: WatchedRun[], now: number, max = 30, titles?: Titles): string {
  if (!runs.length) return "No runtime runs for this project.";
  const sorted = byExecuting(runs);
  const exec = sorted.filter((r) => isExecutingState(r.state)).length;
  const waiting = sorted.filter((r) => isWaitingState(r.state)).length;
  const head = `${ICON.brand} luuna runs ${ICON.dot} ${ICON.executing} ${exec} executing ${ICON.dot} ${ICON.waiting} ${waiting} waiting ${ICON.dot} ${runs.length} total`;
  const rows = columns(sorted.slice(0, max).map((r) => runCells(r, now, plainTheme, titles))).map((l) => `  ${l}`);
  if (sorted.length > max) rows.push(`  +${sorted.length - max} more · lu run list`);
  return [head, ...rows].join("\n");
}

/** /luuna-runs: list this project's runs. Reads only. */
export function registerRunsCommand(pi: ExtensionAPI, host: LuunaHost, opts: { write?: (t: string) => void; now?: () => number } = {}): void {
  const write = opts.write ?? ((text: string) => void process.stderr.write(`${text}\n`));
  pi.registerCommand(RUNS_COMMAND, {
    description: "List this project's Luuna runtime runs, executing first",
    handler: async (_args, ctx) => {
      const tell = (text: string, level: "info" | "warning" | "error") => (ctx.hasUI ? ctx.ui.notify(text, level) : write(`luuna: ${text}`));
      const client = host.runtime?.();
      if (!client) return tell("Runtime mode is not active here, so there are no runtime runs to list. Check lu health.", "warning");
      if (client.problem) return tell(`Cannot list runs: ${client.problem}`, "warning");
      const r = await client.run(["run", "list", "--json"], { signal: ctx.signal, timeoutMs: 20_000 });
      if (!r.ok) return tell(`lu run list failed (exit ${r.code}): ${(r.stderr || r.stdout).trim().slice(0, 400)}`, "error");
      const project = await resolveProjectId(client, ctx.cwd, ctx.signal);
      const runs = parseRuns(r.json).filter((x) => !project || !x.project || x.project === project);
      const titles = new Map<string, string>();
      for (const id of [...new Set(runs.map((x) => x.ticket).filter((x): x is string => !!x))].slice(0, 10)) {
        const t = await client.run(["tickets", "show", id, "--json"], { signal: ctx.signal, timeoutMs: 10_000 }).catch(() => undefined);
        const title = str((t?.json as any)?.title);
        if (title) titles.set(id, title);
      }
      tell(runsListing(runs, (opts.now ?? Date.now)(), 30, titles), "info");
    },
  });
}
