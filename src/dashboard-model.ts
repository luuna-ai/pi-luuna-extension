/**
 * The /luuna dashboard's state, screens, key handling and line rendering, as pure functions.
 *
 * src/dashboard.ts runs lu and drives Pi's UI; this file only turns data into screens and keys
 * into navigation, so test/dashboard.test.ts can check it without Pi or lu. A screen is a View:
 * a body of text, selectable rows and letter shortcuts, each bound to an Action. "push" and
 * "back" are navigation the panel does itself; every other action is an effect the controller
 * performs (run lu, ask a question, send a command) before it shows the panel again.
 *
 * Store text (ticket titles and details, memory records, prompt descriptions, lu's own output) is
 * written by whoever edits the repository, so every piece of it goes through clean() before it is
 * painted or shown: no escape sequence or control character from a store reaches the terminal.
 */
import { relTime, shortId, stateLook, waitingFor } from "./render.ts";
import { isExecutingState, isWaitingState } from "./run-states.ts";
import { decodePrintableKey, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// ── Data ─────────────────────────────────────────────────────────────────────────────

/** The four stores, named as in src/workspace.ts (STORE, hasStore). */
export type Store = "tickets" | "memory" | "prompts" | "intent";

/** What a lu call returns (LuResult from src/lu.ts satisfies it). */
export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

export interface Ticket {
  id: string;
  title: string;
  priority?: number;
  type?: string;
  status?: string;
  assignee?: string;
}

export interface PromptInfo {
  name: string;
  description?: string;
  status?: string;
}

export interface MemoryMatch {
  id: string;
  domain: string;
  type: string;
  content: string;
}

/** A value read from lu, or why it could not be read. */
export interface Loaded<T> {
  value?: T;
  error?: string;
}

export interface Snapshot {
  root: string;
  bin?: string;
  agent: string;
  stores: Record<Store, boolean>;
  /** Up to READY_LIMIT + 1 ready tickets; more than READY_LIMIT reads as "200+". */
  ready: Loaded<Ticket[]>;
  /** Count per `lu intent queue` section (questions, proposals, ...). */
  queue: Loaded<Record<string, number>>;
  memory: Loaded<{ records: number; domains: number }>;
  prompts: Loaded<PromptInfo[]>;
  /** The workflow switch and any problems found reading Luuna's settings files. */
  workflow: { enabled: boolean; command: string; diagnostics: string[] };
  /** The Luuna runtime, when one is configured; undefined in local mode (no runtime client). */
  runtime?: RuntimeSnapshot;
  /** The runtime-mode preflight warnings (the footer counts them). */
  warnings?: string[];
}

/** One run from `lu run list --json`, as the dashboard shows it. */
export interface RuntimeRun {
  id: string;
  status: string;
  phase?: string;
  ticket?: string;
  title?: string;
  at?: string;
  /** A live worker task (counts toward the runtime's limit). */
  active: boolean;
  /** Not finished, but no worker runs (plan_ready, approved, reviewed, testing_blocked, ...). */
  waiting?: boolean;
}

export interface RuntimeSnapshot {
  /** Why the runtime client cannot be used at all, or undefined. */
  problem?: string;
  health: Loaded<{ status: string; build: string }>;
  /** This project's runs, newest first. */
  runs: Loaded<RuntimeRun[]>;
}

export interface Data {
  snap: Snapshot;
  /** `lu tickets show-issue` text per ticket id. */
  details: Record<string, string>;
  /** The last memory search. */
  search?: { query: string; matches: MemoryMatch[] };
  /** `lu run show` plus the latest events, per run id. */
  runDetails?: Record<string, string>;
}

/** How many ready tickets the dashboard lists; it asks lu for one more to know there are more. */
export const READY_LIMIT = 200;

// ── Terminal safety ─────────────────────────────────────────────────────────────────

/**
 * Whole escape sequences: CSI (ESC [ ... final), OSC (ESC ] ... BEL or ST), DCS/SOS/PM/APC
 * (ESC P, X, ^, _ ... ST), other ESC sequences (ESC intermediates final), and their 8-bit C1 forms.
 */
const ESCAPE_SEQUENCES =
  /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|[PX^_][^\u001b]*(?:\u001b\\)?|[ -/]*[0-~])|\u009b[0-?]*[ -/]*[@-~]|[\u0090\u0098\u009d\u009e\u009f][^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)?/g;
/** C0 controls except tab and newline, DEL, C1 controls, and bidirectional overrides and isolates. */
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** Store or lu text made safe to print: escape sequences and control characters removed. */
export function clean(text: string): string {
  return text.replace(ESCAPE_SEQUENCES, "").replace(CONTROL_CHARACTERS, "");
}

// ── Which lu calls the dashboard may make ───────────────────────────────────────────

/**
 * Every `lu <group> <verb>` the dashboard runs. All are local verbs (`lu --component-verb` exits 0);
 * the two writes are claim and close. No intent write is here: the dashboard only reads the queue.
 * `lu tickets list` and `lu prompts list` are runtime verbs and must never be added.
 */
export const DASHBOARD_VERBS: ReadonlySet<string> = new Set([
  "tickets ready",
  "tickets show-issue",
  "tickets claim",
  "tickets close",
  "memory search",
  "memory prime",
  "memory status",
  "prompts query",
  "prompts resolve",
  "intent queue",
]);

/** True for an Intent identity that names a person ("human:..."); the dashboard never acts as one. */
export function isHumanIdentity(name: string): boolean {
  return /^human:/i.test(name.trim());
}

/** True for a value lu would read as a flag (it starts with "-"); such ids and names are refused. */
export function looksLikeFlag(value: string): boolean {
  return value.startsWith("-");
}

/** Why the dashboard refuses to run these lu words, or undefined when it may. */
export function refusal(args: readonly string[]): string | undefined {
  const verb = args.slice(0, 2).join(" ");
  if (!DASHBOARD_VERBS.has(verb)) return `the /luuna dashboard does not run \`lu ${clean(verb)}\``;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if ((a === "--as" && isHumanIdentity(args[i + 1] ?? "")) || /^--as=human:/i.test(a)) {
      return "the /luuna dashboard acts only as the agent, never as a person";
    }
  }
  return undefined;
}

// ── Reading lu output ───────────────────────────────────────────────────────────────

/**
 * The runtime verbs the dashboard may run: read-only ones only. It never starts, approves,
 * cancels or publishes anything; those go through the lu_runtime tool and its gates.
 */
export function runtimeRefusal(args: readonly string[]): string | undefined {
  const [verb, sub] = args;
  if (verb === "health" && args.every((a, i) => i === 0 || a === "--json")) return undefined;
  // The project lookup (resolveProjectId): `lu projects --json` and `lu project <id> --json`.
  if (verb === "projects" && args.length === 2 && sub === "--json") return undefined;
  if (verb === "project" && args.length === 3 && sub && !sub.startsWith("-") && args[2] === "--json") return undefined;
  if (verb === "run" && (sub === "list" || sub === "show" || sub === "events")) {
    if (sub !== "list" && (!args[2] || looksLikeFlag(args[2]))) return `refused: run ${sub} needs a run id`;
    return undefined;
  }
  return `refused: the dashboard runs only read-only runtime verbs (health, run list|show|events), not "${clean(args.join(" "))}"`;
}

const TERMINAL_RUN = /^(succeeded|success|failed|failure|error|errored|cancelled|canceled|completed|complete|done|published|aborted|abandoned|rejected|merged|closed|superseded)$/i;

/** What RuntimeClient.run() returns. */
export interface RuntimeRunResult {
  ok?: boolean;
  code: number;
  json?: unknown;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

const trimSep = (p: string) => p.replace(/[\\/]+$/, "");

/** Runs from `lu run list --json` (an array or {runs: [...]}), for the project at `root`, newest first. */
export function parseRuns(r: RuntimeRunResult, root: string, project?: string): Loaded<RuntimeRun[]> {
  const j: any = r.json ?? json(r.stdout);
  const list: unknown = Array.isArray(j) ? j : Array.isArray(j?.runs) ? j.runs : Array.isArray(j?.items) ? j.items : undefined;
  if (r.code !== 0 || !Array.isArray(list)) return { error: failure(r) };
  const base = trimSep(root).split(/[\\/]/).filter(Boolean).pop();
  const ours = (x: any): boolean => {
    const pid = x?.project_id;
    if (project && typeof pid === "string" && pid) return pid === project;
    for (const key of ["project_root", "repo_root", "repository", "repo_path", "root", "project_path"]) {
      const v = x?.[key];
      if (typeof v === "string" && v) return trimSep(v) === trimSep(root);
    }
    for (const key of ["project", "project_name", "repo"]) {
      const v = x?.[key];
      if (typeof v === "string" && v) return v === root || trimSep(v).split(/[\\/]/).pop() === base;
    }
    return true; // no project field: the list is taken as already scoped to this project
  };
  const runs: RuntimeRun[] = [];
  for (const x of list as any[]) {
    const id = str(x?.id ?? x?.run_id);
    if (!id || !ours(x)) continue;
    const status = str(x.status ?? x.state) ?? "unknown";
    runs.push({
      id,
      status,
      phase: str(x.phase ?? x.stage),
      ticket: str(x.ticket_id ?? x.ticket ?? x.metadata?.ticket_id),
      title: str(x.title ?? x.ticket_title),
      at: str(x.created_at ?? x.started_at ?? x.updated_at ?? x.at),
      active: typeof x.active === "boolean" ? x.active : !TERMINAL_RUN.test(status) && isExecutingState(status),
      waiting: !TERMINAL_RUN.test(status) && isWaitingState(status),
    });
  }
  runs.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  return { value: runs };
}

/** Health from RuntimeClient.health(): status and the build hash, or why it failed. */
export function parseHealth(h: { status?: unknown; build_identity?: unknown; error?: unknown }): Loaded<{ status: string; build: string }> {
  if (typeof h.error === "string") return { error: clean(h.error) };
  return { value: { status: str(h.status) ?? "unknown", build: str(h.build_identity) ?? "unknown" } };
}

/** "ok · build abcd1234", or why the runtime cannot be used. */
export function runtimeLabel(s: Snapshot): string {
  const rt = s.runtime;
  if (!rt) return "not used (local mode)";
  if (rt.problem) return `unavailable: ${rt.problem}`;
  if (rt.health.error) return `unavailable: ${rt.health.error}`;
  const h = rt.health.value!;
  return `${h.status} · build ${h.build.replace(/^sha256:/, "").slice(0, 8)}`;
}

export function runsLabel(s: Snapshot): string {
  const runs = s.runtime?.runs;
  if (!runs) return "no runtime";
  if (runs.error) return `unavailable: ${runs.error}`;
  const all = runs.value ?? [];
  return `${all.filter((r) => r.active).length} executing · ${all.filter((r) => r.waiting).length} waiting · ${all.length} in this project`;
}

const runtimeUp = (s: Snapshot) => !!s.runtime && !s.runtime.problem && !s.runtime.health.error;

function json(stdout: string): any {
  try {
    return JSON.parse(stdout);
  } catch {
    return undefined;
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? clean(v) : undefined);

/** One line saying why a lu call failed. */
export function failure(r: RunResult): string {
  if (r.timedOut) return "lu timed out";
  const j = json(r.stdout);
  const text = clean((typeof j?.error === "string" && j.error) || r.stderr.trim() || r.stdout.trim()).trim();
  return text ? (text.split("\n")[0] ?? text) : `lu exited ${r.code}`;
}

function ok(r: RunResult): any {
  const j = json(r.stdout);
  return r.code === 0 && !r.timedOut && j && j.success !== false ? j : undefined;
}

export function parseReady(r: RunResult): Loaded<Ticket[]> {
  const j = ok(r);
  if (!j || !Array.isArray(j.issues)) return { error: failure(r) };
  const value = j.issues
    .filter((i: any) => i && typeof i.id === "string" && clean(i.id))
    .map((i: any): Ticket => ({
      id: clean(i.id),
      title: str(i.title) ?? "",
      priority: typeof i.priority === "number" ? i.priority : undefined,
      type: str(i.type),
      status: str(i.status),
      assignee: str(i.assignee),
    }));
  return { value };
}

export function parseQueue(r: RunResult): Loaded<Record<string, number>> {
  const j = ok(r);
  if (!j) return { error: failure(r) };
  const value: Record<string, number> = {};
  for (const [key, list] of Object.entries(j)) if (Array.isArray(list)) value[clean(key)] = list.length;
  return { value };
}

export function parseMemoryStatus(r: RunResult): Loaded<{ records: number; domains: number }> {
  const j = ok(r);
  if (!j || !Array.isArray(j.domains)) return { error: failure(r) };
  const records = j.domains.reduce((n: number, d: any) => n + (typeof d?.count === "number" ? d.count : 0), 0);
  return { value: { records, domains: j.domains.length } };
}

export function parsePrompts(r: RunResult): Loaded<PromptInfo[]> {
  const j = ok(r);
  if (!j || !Array.isArray(j.prompts)) return { error: failure(r) };
  const value = j.prompts
    .filter((p: any) => p && typeof p.name === "string" && clean(p.name))
    .map((p: any): PromptInfo => ({ name: clean(p.name), description: str(p.description), status: str(p.status) }));
  return { value };
}

export function parseMemorySearch(r: RunResult): Loaded<MemoryMatch[]> {
  const j = ok(r);
  if (!j || !Array.isArray(j.domains)) return { error: failure(r) };
  const value: MemoryMatch[] = [];
  for (const d of j.domains) {
    for (const m of Array.isArray(d?.matches) ? d.matches : []) {
      const content = [m?.content, m?.description, m?.title, m?.name].map(str).find(Boolean) ?? "";
      const resolution = str(m?.resolution);
      value.push({
        id: str(m?.id) ?? "?",
        domain: str(d?.domain) ?? "?",
        type: str(m?.type) ?? "record",
        content: content + (resolution ? `\n\nResolution: ${resolution}` : ""),
      });
    }
  }
  return { value };
}

/** A resolved Beacon prompt without its YAML front matter, ready for the editor. */
export function stripFrontmatter(text: string): string {
  return clean(text).replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^\s*\n/, "").replace(/\s+$/, "") + "\n";
}

// ── Labels ──────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const QUEUE_WORDS: Record<string, [string, string]> = {
  think: ["to think through", "to think through"],
  questions: ["open question", "open questions"],
  proposals: ["pending proposal", "pending proposals"],
  sprouts: ["open sprout", "open sprouts"],
  built: ["ready to mark built", "ready to mark built"],
  expiring: ["expiring soon", "expiring soon"],
};

/** The ready count as shown ("3", "200+"), or undefined when it is unknown (no store, lu failed). */
export function readyCount(s: Snapshot): string | undefined {
  if (!s.stores.tickets || s.ready.error || !s.ready.value) return undefined;
  const n = s.ready.value.length;
  return n > READY_LIMIT ? `${READY_LIMIT}+` : String(n);
}

export function readyLabel(s: Snapshot): string {
  if (!s.stores.tickets) return "no ticket store here (/luuna-init creates one)";
  if (s.ready.error || !s.ready.value) return `unavailable: ${s.ready.error ?? "not read"}`;
  const n = readyCount(s)!;
  return n === "0" ? "0 ready to start (open tickets may be blocked or claimed)" : `${n} ready to start`;
}

/** The intent queue in words. Empty reads as "nothing waits for a person", never as "no tickets". */
export function queueLabel(s: Snapshot): string {
  if (!s.stores.intent) return "no intent store here";
  if (s.queue.error) return `unavailable: ${s.queue.error}`;
  const parts = Object.entries(s.queue.value ?? {})
    .filter(([, n]) => n > 0)
    .map(([key, n]) => {
      const [one, many] = QUEUE_WORDS[key] ?? [key, key];
      return `${n} ${n === 1 ? one : many}`;
    });
  return parts.length ? `${parts.join(" · ")} (waiting for a person)` : "empty: no intent decisions wait for a person";
}

export function memoryLabel(s: Snapshot): string {
  if (!s.stores.memory) return "no Atlas store here";
  if (s.memory.error) return `unavailable: ${s.memory.error}`;
  const m = s.memory.value ?? { records: 0, domains: 0 };
  return `${plural(m.records, "record")} in ${plural(m.domains, "domain")}`;
}

export function promptsLabel(s: Snapshot): string {
  if (!s.stores.prompts) return "no Beacon store here";
  if (s.prompts.error) return `unavailable: ${s.prompts.error}`;
  return plural(s.prompts.value?.length ?? 0, "prompt");
}

const priority = (t: Ticket) => (t.priority === undefined ? "" : `P${t.priority} `);

/** The status as plain text, for notify() and stderr: print and JSON modes, RPC, `/luuna status`. */
export function statusText(s: Snapshot): string {
  const L = (name: string, value: string) => `${name.padEnd(15)}${value}`;
  const lines = [
    L("Repository", s.root),
    L("lu", `${s.bin ?? "not available"}${s.runtime ? "" : " (local verbs, no runtime)"}`),
    L("Agent", s.agent),
  ];
  if (s.runtime) lines.push(L("Runtime", runtimeLabel(s)), L("Runs", runsLabel(s)));
  for (const w of s.warnings ?? []) lines.push(L("Warning", w));
  lines.push(L("Ready tickets", readyLabel(s)));
  const tickets = (s.ready.value ?? []).slice(0, READY_LIMIT);
  for (const t of tickets.slice(0, 5)) lines.push(`  ${t.id}  ${priority(t)}${t.title}`);
  if (tickets.length > 5) lines.push(`  … ${readyCount(s) === `${READY_LIMIT}+` ? `${READY_LIMIT - 5}+` : tickets.length - 5} more`);
  lines.push(L("Intent queue", queueLabel(s)), L("Memory", memoryLabel(s)), L("Prompts", promptsLabel(s)));
  for (const d of s.workflow.diagnostics) lines.push(L("Settings", d));
  return clean(`Luuna\n${lines.join("\n")}`);
}

// ── Navigation ──────────────────────────────────────────────────────────────────────

export type Route =
  | { screen: "home" }
  | { screen: "tickets" }
  | { screen: "ticket"; id: string }
  | { screen: "memory" }
  | { screen: "matches" }
  | { screen: "prompts" }
  | { screen: "runs" }
  | { screen: "run"; id: string }
  | { screen: "text"; title: string; text: string };

export type Action =
  | { type: "push"; route: Route }
  | { type: "back" }
  | { type: "close" }
  | { type: "refresh" }
  | { type: "open-ticket"; id: string }
  | { type: "open-run"; id: string }
  | { type: "claim"; id: string }
  | { type: "workflow"; id: string }
  | { type: "close-ticket"; id: string }
  | { type: "open-queue" }
  | { type: "memory-search" }
  | { type: "memory-file" }
  | { type: "insert-prompt"; name: string }
  | { type: "preview-prompt"; name: string };

export interface Frame {
  route: Route;
  cursor: number;
  scroll: number;
}

/** The screens opened so far; the last one is shown. */
export type Nav = readonly Frame[];

const frame = (route: Route): Frame => ({ route, cursor: 0, scroll: 0 });

/** The first screens for `/luuna [tickets|memory|prompts]`: home, then the one named. */
export function startNav(arg = ""): Nav {
  const word = arg.trim().toLowerCase();
  const home = frame({ screen: "home" });
  if (word === "tickets" || word === "memory" || word === "prompts" || word === "runs") return [home, frame({ screen: word })];
  return [home];
}

export function current(nav: Nav): Frame {
  return nav[nav.length - 1] ?? frame({ screen: "home" });
}

/** Applies navigation (push, back); any other action comes back as the effect to perform. */
export function navigate(nav: Nav, action: Action): { nav: Nav; effect?: Action } {
  if (action.type === "push") return { nav: [...nav, frame(action.route)] };
  if (action.type === "back") return nav.length > 1 ? { nav: nav.slice(0, -1) } : { nav, effect: { type: "close" } };
  return { nav, effect: action };
}

/** Drops every screen from the first one matching `drop` upward (e.g. a closed ticket's screens). */
export function popTo(nav: Nav, drop: (route: Route) => boolean): Nav {
  const at = nav.findIndex((f) => drop(f.route));
  return at > 0 ? nav.slice(0, at) : nav;
}

/** A key the panel understands: a navigation name, or one printable character. */
export type Key = "up" | "down" | "pageUp" | "pageDown" | "enter" | "cancel" | (string & {});

/** The part of Pi's injected KeybindingsManager the panel uses. */
export interface KeyMatcher {
  matches(data: string, keybinding: "tui.select.up" | "tui.select.down" | "tui.select.pageUp" | "tui.select.pageDown" | "tui.select.confirm" | "tui.select.cancel"): boolean;
}

/** Raw terminal input to a Key, using the configured keybindings for navigation. */
export function toKey(data: string, kb: KeyMatcher): Key | undefined {
  if (kb.matches(data, "tui.select.cancel")) return "cancel";
  if (kb.matches(data, "tui.select.confirm")) return "enter";
  if (kb.matches(data, "tui.select.up")) return "up";
  if (kb.matches(data, "tui.select.down")) return "down";
  if (kb.matches(data, "tui.select.pageUp")) return "pageUp";
  if (kb.matches(data, "tui.select.pageDown")) return "pageDown";
  const printable = decodePrintableKey(data) ?? (data.length === 1 && data.charCodeAt(0) >= 32 ? data : undefined);
  return printable && printable.length === 1 ? printable : undefined;
}

/**
 * One key press on the shown screen. Up/down move the selection (or scroll a screen without rows),
 * enter runs the selected row, esc goes back (and closes on the first screen), q closes from
 * anywhere, and letters run the screen's shortcuts.
 */
export function handleKey(nav: Nav, view: View, key: Key, pageSize = 10): { nav: Nav; effect?: Action } {
  const top = current(nav);
  const n = view.rows.length;
  const cursor = n ? Math.min(Math.max(0, top.cursor), n - 1) : 0;
  const set = (patch: Partial<Frame>) => ({ nav: [...nav.slice(0, -1), { ...top, cursor, ...patch }] });
  switch (key) {
    case "cancel":
      return navigate(nav, { type: "back" });
    case "up":
      return n ? set({ cursor: (cursor - 1 + n) % n }) : set({ scroll: Math.max(0, top.scroll - 1) });
    case "down":
      return n ? set({ cursor: (cursor + 1) % n }) : set({ scroll: top.scroll + 1 });
    case "pageUp":
      return n ? set({ cursor: Math.max(0, cursor - pageSize) }) : set({ scroll: Math.max(0, top.scroll - pageSize) });
    case "pageDown":
      return n ? set({ cursor: Math.min(n - 1, cursor + pageSize) }) : set({ scroll: top.scroll + pageSize });
    case "enter":
      return navigate(nav, n ? view.rows[cursor]!.action : { type: "back" });
    case "q":
      return { nav, effect: { type: "close" } };
  }
  const hit = (n ? view.rows[cursor]!.keys?.find((k) => k.key === key) : undefined) ?? view.shortcuts.find((s) => s.key === key);
  return hit ? navigate(nav, hit.action) : { nav };
}

// ── Screens ─────────────────────────────────────────────────────────────────────────

export type Tone = "accent" | "muted" | "dim" | "success" | "warning" | "error" | "text" | "borderMuted";

/** The part of Pi's Theme the dashboard paints with. */
export interface Paint {
  fg(tone: Tone, text: string): string;
  bold(text: string): string;
}

export const PLAIN: Paint = { fg: (_tone, text) => text, bold: (text) => text };

export interface Shortcut {
  key: string;
  label: string;
  action: Action;
}

export interface Row {
  label: string;
  detail?: string;
  action: Action;
  /** What `action` does, in words, where a dialog has to offer it next to `keys` (RPC). */
  verb?: string;
  /** Letter keys that act on this row when it is selected. */
  keys?: Shortcut[];
}

export interface View {
  title: string;
  /** One line for a dialog title (RPC), where the body is not shown. */
  summary?: string;
  /** Lines pinned above the body; they never scroll away. */
  head?: string[];
  body: string[];
  rows: Row[];
  shortcuts: Shortcut[];
  /**
   * Set when the body is a preview: renderView cuts it to the room left by the head and the rows,
   * ending with "… N more lines · <clip>", so the rows stay on screen without scrolling.
   */
  clip?: string;
}

const push = (route: Route): Action => ({ type: "push", route });

/** A ticket's details split into the header (id and status, title) and the rest. */
export function splitDetails(text: string): { head: string[]; rest: string[] } {
  const lines = text ? text.split("\n") : [];
  const title = lines.findIndex((l) => /^Title:/.test(l));
  const count = title >= 0 && title < 4 ? title + 1 : Math.min(1, lines.length);
  return { head: lines.slice(0, count), rest: lines.slice(count) };
}

export function buildView(route: Route, data: Data, paint: Paint = PLAIN): View {
  const s = data.snap;
  const L = (name: string, value: string) => paint.fg("muted", name.padEnd(15)) + value;
  const missing = (what: string) => [paint.fg("warning", `No ${what} store in this repository. Run /luuna-init to create one.`)];
  switch (route.screen) {
    case "home": {
      const count = readyCount(s);
      const rows: Row[] = [
        {
          label: "Tickets",
          detail: !s.stores.tickets ? "no store" : count === undefined ? "unavailable" : `${count} ready`,
          action: push({ screen: "tickets" }),
        },
      ];
      if (s.stores.intent) rows.push({ label: "Intent queue", detail: "what waits for a person (read-only)", action: { type: "open-queue" } });
      rows.push(
        { label: "Memory", detail: "search, records for a file", action: push({ screen: "memory" }) },
        { label: "Prompts", detail: "insert one into the editor for review", action: push({ screen: "prompts" }) },
      );
      if (s.runtime) rows.push({ label: "Runs", detail: runtimeUp(s) ? runsLabel(s) : "runtime unavailable", action: push({ screen: "runs" }) });
      rows.push(
        { label: "Refresh", detail: "read everything again", action: { type: "refresh" } },
      );
      const shortcuts: Shortcut[] = [{ key: "t", label: "tickets", action: push({ screen: "tickets" }) }];
      if (s.stores.intent) shortcuts.push({ key: "i", label: "intent queue", action: { type: "open-queue" } });
      shortcuts.push(
        { key: "m", label: "memory", action: push({ screen: "memory" }) },
        { key: "p", label: "prompts", action: push({ screen: "prompts" }) },
      );
      if (s.runtime) shortcuts.push({ key: "u", label: "runs", action: push({ screen: "runs" }) });
      shortcuts.push(
        { key: "r", label: "refresh", action: { type: "refresh" } },
      );
      const name = clean(s.root.split(/[\\/]/).filter(Boolean).pop() ?? s.root);
      const warn = (text: string, bad: unknown) => (bad ? paint.fg("warning", clean(text)) : clean(text));
      const body = [
        L("Repository", clean(s.root)),
        L("lu", `${clean(s.bin ?? "not available")} ${paint.fg("dim", s.runtime ? "· runtime mode" : "· local verbs, no runtime")}`),
        L("Agent", clean(s.agent)),
      ];
      if (s.runtime) body.push(L("Runtime", warn(runtimeLabel(s), !runtimeUp(s))), L("Runs", warn(runsLabel(s), s.runtime.runs.error)));
      for (const w of s.warnings ?? []) body.push(L("Warning", paint.fg("warning", clean(w))));
      body.push(
        "",
        L("Ready tickets", warn(readyLabel(s), s.ready.error)),
        L("Intent queue", warn(queueLabel(s), s.queue.error)),
        L("Memory", warn(memoryLabel(s), s.memory.error)),
        L("Prompts", warn(promptsLabel(s), s.prompts.error)),
      );
      for (const d of s.workflow.diagnostics) body.push(L("Settings", paint.fg("warning", clean(d))));
      return {
        title: `Luuna · ${name}`,
        summary: clean(`Ready tickets: ${readyLabel(s)} · Intent queue: ${queueLabel(s)}`),
        body,
        rows,
        shortcuts,
      };
    }
    case "tickets": {
      const count = readyCount(s);
      const tickets = (s.ready.value ?? []).slice(0, READY_LIMIT);
      const refresh: Shortcut = { key: "r", label: "refresh", action: { type: "refresh" } };
      if (!s.stores.tickets) return { title: "Ready tickets", body: missing("ticket"), rows: [], shortcuts: [] };
      if (count === undefined) {
        return {
          title: "Ready tickets (unavailable)",
          summary: "Ready tickets are unavailable.",
          body: [paint.fg("warning", clean(`Could not read ready tickets: ${s.ready.error ?? "not read"}`))],
          rows: [],
          shortcuts: [refresh],
        };
      }
      const title = `Ready tickets (${count})`;
      if (!tickets.length) {
        return { title, summary: "No ready tickets.", body: ["No ticket is ready to start: open tickets may be blocked, claimed or scheduled."], rows: [], shortcuts: [refresh] };
      }
      const shown = count === `${READY_LIMIT}+` ? `the first ${READY_LIMIT} of more than ${READY_LIMIT}` : `${count}`;
      return {
        title,
        summary: `${shown} ready, highest priority first`,
        body: [paint.fg("muted", `${shown} ready, highest priority first. Open one to claim it or start its workflow.`)],
        rows: tickets.map((t) => ({
          label: clean(t.id),
          detail: clean(`${priority(t)}${t.title}${t.assignee ? ` (@${t.assignee})` : ""}`),
          action: { type: "open-ticket", id: t.id },
        })),
        shortcuts: [refresh],
      };
    }
    case "ticket": {
      const id = route.id;
      const shownId = clean(id);
      const text = clean(data.details[id] ?? "").replace(/\s+$/, "");
      const { head, rest } = splitDetails(text || "(no details)");
      const workflow = `/${s.workflow.command} ${shownId}`;
      const title = s.ready.value?.find((t) => t.id === id)?.title;
      const details = push({ screen: "text", title: shownId, text: text || "(no details)" });
      return {
        title: shownId,
        summary: clean(title ? `${id} · ${title}` : id),
        head: head.map((line, i) => (i === 0 ? paint.bold(line) : line)),
        body: rest,
        clip: "d shows all",
        rows: [
          { label: "Claim", detail: clean(`lu tickets claim ${id} --as ${s.agent}`), action: { type: "claim", id } },
          { label: "Start workflow", detail: s.workflow.enabled ? `sends ${workflow}` : "off in Luuna settings", action: { type: "workflow", id } },
          { label: "Read full details", action: details },
          { label: "Close ticket…", detail: "asks for a reason, then confirms", action: { type: "close-ticket", id } },
        ],
        shortcuts: [
          { key: "c", label: "claim", action: { type: "claim", id } },
          { key: "w", label: "workflow", action: { type: "workflow", id } },
          { key: "d", label: "details", action: details },
          { key: "x", label: "close ticket", action: { type: "close-ticket", id } },
        ],
      };
    }
    case "memory": {
      if (!s.stores.memory) return { title: "Project memory (Atlas)", body: missing("Atlas"), rows: [], shortcuts: [] };
      const rows: Row[] = [
        { label: "Search memory…", detail: "lu memory search", action: { type: "memory-search" } },
        { label: "Records for a file…", detail: "lu memory prime --files", action: { type: "memory-file" } },
      ];
      if (data.search) rows.push({ label: "Last search results", detail: clean(`"${data.search.query}"`), action: push({ screen: "matches" }) });
      return {
        title: "Project memory (Atlas)",
        summary: clean(memoryLabel(s)),
        body: [L("Memory", clean(memoryLabel(s)))],
        rows,
        shortcuts: [
          { key: "s", label: "search", action: { type: "memory-search" } },
          { key: "f", label: "file", action: { type: "memory-file" } },
        ],
      };
    }
    case "matches": {
      const search = data.search ?? { query: "", matches: [] };
      const query = clean(search.query);
      const again: Shortcut = { key: "s", label: "new search", action: { type: "memory-search" } };
      const title = `Memory search: ${query}`;
      if (!search.matches.length) return { title, body: [`No records match "${query}".`], rows: [], shortcuts: [again] };
      return {
        title,
        summary: `${plural(search.matches.length, "record")} match`,
        body: [paint.fg("muted", `${plural(search.matches.length, "record")} match. Open one to read it.`)],
        rows: search.matches.map((m) => ({
          label: clean(m.id),
          detail: clean(`${m.type} · ${m.content.split("\n")[0] ?? ""}`),
          action: push({ screen: "text", title: clean(`${m.id} · ${m.domain} · ${m.type}`), text: clean(m.content) }),
        })),
        shortcuts: [again],
      };
    }
    case "prompts": {
      const title = "Prompts (Beacon)";
      if (!s.stores.prompts) return { title, body: missing("Beacon"), rows: [], shortcuts: [] };
      if (s.prompts.error) return { title, body: [paint.fg("warning", clean(`Could not read prompts: ${s.prompts.error}`))], rows: [], shortcuts: [] };
      const prompts = s.prompts.value ?? [];
      if (!prompts.length) {
        return { title, body: ["No prompts yet. Create one in a terminal with lu prompts create, then lu prompts emit."], rows: [], shortcuts: [] };
      }
      return {
        title,
        summary: "Insert a resolved prompt into the editor for review (nothing is sent)",
        body: [paint.fg("muted", "Selecting a prompt resolves it and puts it in the editor for you to review. Nothing is sent.")],
        rows: prompts.map((p) => ({
          label: clean(p.name),
          detail: clean([p.status && p.status !== "active" ? `[${p.status}]` : "", p.description ?? ""].filter(Boolean).join(" ")),
          action: { type: "insert-prompt", name: p.name },
          verb: "Insert into the editor",
          keys: [{ key: "v", label: "preview", action: { type: "preview-prompt", name: p.name } }],
        })),
        shortcuts: [],
      };
    }
    case "runs": {
      const refresh: Shortcut = { key: "r", label: "refresh", action: { type: "refresh" } };
      const say = (text: string): View => ({ title: "Runs", body: [paint.fg("warning", clean(text))], rows: [], shortcuts: [refresh] });
      if (!runtimeUp(s)) return say(`The runtime is ${runtimeLabel(s)}. Runs live in the runtime; local tickets still work.`);
      if (s.runtime!.runs.error) return say(`Could not list runs: ${s.runtime!.runs.error}`);
      const rank = (r: RuntimeRun) => (r.active ? 0 : r.waiting ? 1 : 2);
      const runs = [...(s.runtime!.runs.value ?? [])].sort((a, b) => rank(a) - rank(b));
      return {
        title: `Runs · ${runsLabel(s)}`,
        summary: clean(`Runtime ${runtimeLabel(s)} · ${runsLabel(s)}`),
        body: runs.length
          ? [paint.fg("dim", "Executing first, then waiting, then finished; newest first within each. Read-only here: start, approve, cancel and publish through the agent's lu_runtime tool.")]
          : ["No runs in this project yet."],
        rows: runs.map((r) => ({
          label: `${stateLook(r.status).icon} ${shortId(r.id)}`,
          detail: clean(
            [r.waiting ? waitingFor(r.status) : r.status.replace(/_/g, " "), r.phase, r.title ?? (r.ticket ? `ticket ${shortId(r.ticket)}` : undefined), relTime(r.at, Date.now())]
              .filter(Boolean)
              .join(" · "),
          ),
          action: { type: "open-run", id: r.id } as Action,
        })),
        shortcuts: [refresh],
      };
    }
    case "run":
      return {
        title: `Run ${clean(route.id)}`,
        body: clean(data.runDetails?.[route.id] ?? "(not loaded)").replace(/\s+$/, "").split("\n"),
        rows: [],
        shortcuts: [{ key: "r", label: "refresh", action: { type: "refresh" } }],
      };
    case "text":
      return { title: clean(route.title), body: clean(route.text).replace(/\s+$/, "").split("\n"), rows: [], shortcuts: [] };
  }
}

// ── Rendering ───────────────────────────────────────────────────────────────────────

/** How the configured navigation keys read in the hint line. */
export interface KeyLabels {
  move: string;
  select: string;
  back: string;
}

export const DEFAULT_KEY_LABELS: KeyLabels = { move: "↑↓", select: "enter", back: "esc" };

const KEY_NAMES: Record<string, string> = { up: "↑", down: "↓", escape: "esc", enter: "enter", return: "enter", pageUp: "pgup", pageDown: "pgdn" };

/** Key labels from the configured keys (KeybindingsManager.getKeys), falling back to the defaults. */
export function keyLabels(getKeys: (id: "tui.select.up" | "tui.select.down" | "tui.select.confirm" | "tui.select.cancel") => readonly string[]): KeyLabels {
  const name = (id: Parameters<typeof getKeys>[0], fallback: string) => {
    const k = getKeys(id)[0];
    return k ? (KEY_NAMES[k] ?? k) : fallback;
  };
  return {
    move: `${name("tui.select.up", "↑")}${name("tui.select.down", "↓")}`,
    select: name("tui.select.confirm", DEFAULT_KEY_LABELS.select),
    back: name("tui.select.cancel", DEFAULT_KEY_LABELS.back),
  };
}

/** Wraps one line to the width; tabs become spaces so widths stay true. */
function wrap(line: string, width: number): string[] {
  return line ? wrapTextWithAnsi(line.replace(/\t/g, "    "), width) : [""];
}

/**
 * A screen as framed terminal lines no wider than `size.width` and, when it fits, no taller than
 * `size.height`. The head stays pinned; with rows, the viewport follows the selection; without,
 * it scrolls by `frame.scroll`. Returns the scroll actually used so the caller can keep it.
 */
export function renderView(
  view: View,
  frame: Frame,
  depth: number,
  size: { width: number; height: number },
  paint: Paint = PLAIN,
  labels: KeyLabels = DEFAULT_KEY_LABELS,
): { lines: string[]; scroll: number } {
  const width = Math.max(24, size.width);
  const inner = width - 4;
  const n = view.rows.length;
  const cursor = n ? Math.min(Math.max(0, frame.cursor), n - 1) : 0;

  const hint = (key: string, what: string) => `${paint.fg("accent", key)} ${paint.fg("dim", what)}`;
  const headLines = (view.head ?? []).flatMap((line) => wrap(line, inner));
  let body = view.body.flatMap((line) => wrap(line, inner));
  const hints: string[] = [];
  if (n) hints.push(hint(labels.move, "move"), hint(labels.select, "select"));
  else if (body.length > Math.max(3, size.height - 6 - headLines.length)) hints.push(hint(labels.move, "scroll"));
  for (const k of n ? (view.rows[cursor]!.keys ?? []) : []) hints.push(hint(k.key, k.label));
  for (const s of view.shortcuts) hints.push(hint(s.key, s.label));
  hints.push(hint(labels.back, depth > 1 ? "back" : "close"));
  if (depth > 1) hints.push(hint("q", "close"));
  // Pack whole hints into lines, so "esc close" never splits across two.
  const hintLines: string[] = [];
  for (const h of hints) {
    const last = hintLines[hintLines.length - 1];
    if (last !== undefined && visibleWidth(last) + 2 + visibleWidth(h) <= inner) hintLines[hintLines.length - 1] = `${last}  ${h}`;
    else hintLines.push(h);
  }

  // Room for the scrolling part: the height less the borders, the position line, hints and head.
  const room = size.height - 3 - hintLines.length - headLines.length;
  if (view.clip !== undefined) {
    const budget = room - (n ? n + 1 : 0);
    if (body.length > budget) {
      const keep = Math.max(0, budget - 1);
      body = budget >= 1 ? [...body.slice(0, keep), paint.fg("dim", `… ${body.length - keep} more lines · ${view.clip}`)] : [];
    }
  }

  const content = [...body];
  let rowStart = -1;
  if (n) {
    if (content.length) content.push("");
    rowStart = content.length;
    // Details line up in one column, unless a long label would push them off a narrow screen.
    const column = Math.min(Math.max(...view.rows.map((r) => visibleWidth(r.label))), 30, Math.floor(inner / 2));
    view.rows.forEach((row, i) => {
      const on = i === cursor;
      const mark = on ? paint.fg("accent", "❯ ") : "  ";
      const label = on ? paint.fg("accent", paint.bold(row.label)) : row.label;
      const gap = " ".repeat(Math.max(2, column - visibleWidth(row.label) + 2));
      const detail = row.detail ? gap + paint.fg(on ? "text" : "muted", row.detail) : "";
      content.push(truncateToWidth(mark + label + detail, inner));
    });
  }

  const viewport = Math.max(1, Math.min(content.length, room));
  let scroll = Math.max(0, frame.scroll);
  if (rowStart >= 0) {
    const line = rowStart + cursor;
    if (line < viewport) scroll = 0;
    else if (line < scroll) scroll = line;
    else if (line >= scroll + viewport) scroll = line - viewport + 1;
  }
  scroll = Math.min(scroll, Math.max(0, content.length - viewport));

  const border = (text: string) => paint.fg("borderMuted", text);
  const pad = (text: string) => {
    const cut = truncateToWidth(text, inner);
    return border("│ ") + cut + " ".repeat(Math.max(0, inner - visibleWidth(cut))) + border(" │");
  };
  const title = truncateToWidth(` ${paint.fg("accent", "◆")} ${paint.bold(view.title)} `, width - 4);
  const lines = [border("╭─") + title + border("─".repeat(Math.max(0, width - 3 - visibleWidth(title))) + "╮")];
  for (const line of headLines) lines.push(pad(line));
  for (const line of content.slice(scroll, scroll + viewport)) lines.push(pad(line));
  const position = content.length > viewport ? paint.fg("dim", `${scroll + 1}-${Math.min(content.length, scroll + viewport)} of ${content.length}`) : "";
  lines.push(pad(position));
  for (const line of hintLines) lines.push(pad(line));
  lines.push(border("╰" + "─".repeat(width - 2) + "╯"));
  return { lines: lines.map((l) => truncateToWidth(l, size.width)), scroll };
}

// ── The panel component ─────────────────────────────────────────────────────────────

/** What the panel resolves with: the screens as they were, and the effect to perform. */
export interface PanelResult {
  nav: Nav;
  action: Action;
}

export interface PanelOptions {
  nav: Nav;
  data: Data;
  paint: Paint;
  keys: KeyMatcher;
  labels?: KeyLabels;
  /** Rows the panel may use (terminal height). */
  height(): number;
  requestRender(): void;
  done(result: PanelResult): void;
}

/**
 * The component ctx.ui.custom() shows. It moves between screens on its own and calls done() only
 * for an effect (close, refresh, claim, ...), which the controller performs before reopening it.
 */
export function createPanel(o: PanelOptions): { render(width: number): string[]; handleInput(data: string): void; invalidate(): void } {
  let nav = o.nav;
  let finished = false;
  const view = () => buildView(current(nav).route, o.data, o.paint);
  return {
    render(width: number): string[] {
      const top = current(nav);
      const out = renderView(view(), top, nav.length, { width, height: o.height() }, o.paint, o.labels);
      if (out.scroll !== top.scroll) nav = [...nav.slice(0, -1), { ...top, scroll: out.scroll }];
      return out.lines;
    },
    handleInput(data: string): void {
      if (finished) return;
      const key = toKey(data, o.keys);
      if (key === undefined) return;
      const step = handleKey(nav, view(), key, Math.max(1, o.height() - 8));
      nav = step.nav;
      if (step.effect) {
        finished = true;
        o.done({ nav, action: step.effect });
        return;
      }
      o.requestRender();
    },
    invalidate() {},
  };
}
