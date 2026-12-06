/**
 * /luuna: the Luuna dashboard.
 *
 * - Interactive Pi (ctx.mode "tui"): a keyboard-driven overlay (ctx.ui.custom) with the repository
 *   status and screens for tickets, the intent queue, Atlas memory and Beacon prompts.
 * - RPC (custom() returns undefined there): the same screens as select/input/confirm dialogs, each
 *   with a timeout, so a client that never answers cannot hold the command open.
 * - Print and JSON modes (no UI, notify is a no-op): the status is written to stderr; nothing waits.
 *   `/luuna status` shows the same status as one notification in the TUI or over RPC.
 *
 * It runs only the local lu verbs in DASHBOARD_VERBS (src/dashboard-model.ts) through host.run, acts
 * as the agent identity (never as a person), confirms before closing a ticket, and puts a prompt in
 * the editor for review instead of sending it. Store text is cleaned of escape sequences and control
 * characters before it is shown. Screens, keys and rendering live in dashboard-model.ts.
 *
 * With a runtime client (runtime mode), home also shows the runtime's health, build hash and active
 * runs, and `u` opens this project's runs; enter on a run shows `lu run show` and its latest events.
 * Only the read-only runtime verbs in runtimeRefusal (src/dashboard-model.ts) are run. Without a
 * runtime client the dashboard is exactly the local one.
 *
 * Keep the exported name: extensions/luuna/index.ts calls registerDashboard(pi, host, runtime?).
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateHead } from "@earendil-works/pi-coding-agent";
import { isAbsolute, relative, resolve } from "node:path";
import type { LuunaHost } from "./host.ts";
import { loadSettings, type LuunaSettings } from "./settings.ts";
import { WORKFLOW_COMMAND } from "./workflow.ts";
import { hasStore } from "./workspace.ts";
import { resolveProjectId } from "./runtime-watch.ts";
import {
  type Action,
  buildView,
  clean,
  createPanel,
  current,
  type Data,
  failure,
  isHumanIdentity,
  keyLabels,
  looksLikeFlag,
  navigate,
  type Nav,
  type PanelResult,
  parseMemorySearch,
  parseMemoryStatus,
  parseHealth,
  parsePrompts,
  parseRuns,
  parseQueue,
  parseReady,
  PLAIN,
  popTo,
  READY_LIMIT,
  readyLabel,
  refusal,
  type Row,
  type RunResult,
  runtimeRefusal,
  type RuntimeRunResult,
  type RuntimeSnapshot,
  type Snapshot,
  startNav,
  statusText,
  type Store,
  stripFrontmatter,
} from "./dashboard-model.ts";

/** How long an RPC dialog waits for its client before it gives up (resolves as cancelled). */
export const DIALOG_TIMEOUT_MS = 120_000;
/** How long one lu call may take. */
export const LU_TIMEOUT_MS = 30_000;

/** How many of a run's latest events the run screen shows. */
export const RUN_EVENTS_SHOWN = 20;

/**
 * What the dashboard needs from the runtime client (src/runtime-client.ts RuntimeClient satisfies
 * it). Kept structural so the dashboard and its tests do not depend on how the client finds lu.
 */
export interface DashboardRuntime {
  readonly problem: string | undefined;
  health(signal?: AbortSignal): Promise<{ status: string; build_identity: string } | { error: string }>;
  run(args: string[], opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<RuntimeRunResult>;
}

/** What the dashboard needs from Luuna's settings (loadSettings returns more). */
export interface DashboardSettings {
  settings: Pick<LuunaSettings, "workflow">;
  diagnostics?: string[];
}

export interface DashboardDeps {
  pi: Pick<ExtensionAPI, "sendUserMessage">;
  host: LuunaHost;
  /** The workflow switch and settings problems; defaults to loadSettings(ctx). Tests pass their own. */
  settings?: (ctx: ExtensionContext) => DashboardSettings;
  /** Whether a store exists at the repository root; defaults to src/workspace.ts hasStore. */
  hasStore?: (root: string, store: Store) => boolean;
  /** Where messages go without a UI (print and JSON modes). Default: stderr. */
  write?: (text: string) => void;
  /** The runtime client in runtime mode; undefined (or absent) keeps the dashboard local-only. */
  runtime?: (ctx: ExtensionContext) => DashboardRuntime | undefined;
}

const ARGUMENTS = [
  { value: "tickets", label: "tickets", description: "Open on the ready tickets" },
  { value: "memory", label: "memory", description: "Open on project memory (Atlas)" },
  { value: "prompts", label: "prompts", description: "Open on Beacon prompts" },
  { value: "runs", label: "runs", description: "Open on this project's runtime runs (runtime mode)" },
  { value: "status", label: "status", description: "Show the status once, without the dashboard" },
];

/** Text for a notification: cleaned and cut to 60 lines / 8 KB. */
export function display(text: string): string {
  const out = truncateHead(clean(text), { maxLines: 60, maxBytes: 8_192 });
  return out.content + (out.truncated ? "\n[cut here; open /luuna in interactive Pi or use the lu_* tools for the rest]" : "");
}

export function registerDashboard(pi: ExtensionAPI, host: LuunaHost, runtime?: (ctx: ExtensionContext) => DashboardRuntime | undefined): void {
  pi.registerCommand("luuna", {
    description: "Luuna dashboard: status, ready tickets, intent queue, memory, prompts and runtime runs",
    getArgumentCompletions: (prefix) =>
      ARGUMENTS.filter((a) => (runtime || a.value !== "runs") && a.value.startsWith(prefix.trim().toLowerCase())),
    handler: async (args, ctx) => openDashboard({ pi, host, runtime }, ctx, args),
  });
}

/** Runs /luuna in whatever mode Pi is in. Resolves when the dashboard is closed. */
export async function openDashboard(deps: DashboardDeps, ctx: ExtensionContext, args = ""): Promise<void> {
  const write = deps.write ?? ((text: string) => void process.stderr.write(`${text}\n`));
  const say = (text: string, type: "info" | "warning" | "error") => (ctx.hasUI ? ctx.ui.notify(display(text), type) : write(clean(text)));
  const blocked = deps.host.blocked(ctx);
  if (blocked) return say(`luuna: ${blocked}`, "warning");
  const session = new DashboardSession(deps, ctx, startNav(args));
  try {
    await session.load();
    if (!ctx.hasUI || args.trim().toLowerCase() === "status") return say(statusText(session.data.snap), "info");
    if (ctx.mode === "tui" || ctx.mode === undefined) {
      if (await runPanel(session)) return;
    }
    await runDialogs(session);
  } catch (error) {
    say(`luuna: the dashboard failed: ${error instanceof Error ? error.message : String(error)}`, "error");
  }
}

/** The dashboard's data and screens, and the effects behind its actions. Shared by both front ends. */
export class DashboardSession {
  data!: Data;
  nav: Nav;
  readonly ctx: ExtensionContext;
  private deps: DashboardDeps;

  constructor(deps: DashboardDeps, ctx: ExtensionContext, nav: Nav) {
    this.deps = deps;
    this.ctx = ctx;
    this.nav = nav;
  }

  /** Dialog options: no timeout in the terminal (esc cancels), a timeout over RPC. */
  get dialog(): { timeout?: number } {
    return this.ctx.mode === "tui" ? {} : { timeout: DIALOG_TIMEOUT_MS };
  }

  notify(text: string, type: "info" | "warning" | "error" = "info"): void {
    this.ctx.ui.notify(display(text), type);
  }

  /** Runs one lu call, refusing anything outside DASHBOARD_VERBS or acting as a person. */
  async lu(args: readonly string[]): Promise<RunResult> {
    const why = refusal(args);
    if (why) return { code: 126, stdout: "", stderr: why, timedOut: false };
    return this.deps.host.run(this.ctx, args, { timeoutMs: LU_TIMEOUT_MS });
  }

  /** Runs one read-only runtime call, refusing anything else. */
  async rt(client: DashboardRuntime, args: string[]): Promise<RuntimeRunResult> {
    const why = runtimeRefusal(args);
    if (why) return { ok: false, code: 126, stdout: "", stderr: why };
    try {
      return await client.run(args, { timeoutMs: LU_TIMEOUT_MS });
    } catch (error) {
      return { ok: false, code: 1, stdout: "", stderr: error instanceof Error ? error.message : String(error) };
    }
  }

  private client(): DashboardRuntime | undefined {
    try {
      return this.deps.runtime?.(this.ctx);
    } catch {
      return undefined;
    }
  }

  /** The runtime's health and this project's runs; undefined in local mode. */
  private async runtimeSnapshot(root: string): Promise<RuntimeSnapshot | undefined> {
    const client = this.client();
    if (!client) return undefined;
    if (client.problem) return { problem: clean(client.problem), health: { error: clean(client.problem) }, runs: { error: "no runtime" } };
    const health = parseHealth(await client.health().catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) })));
    if (health.error) return { health, runs: { error: "the runtime did not answer" } };
    // The same project scoping as the footer and /luuna-runs: the runtime project of this checkout.
    const project = await resolveProjectId({ run: (args) => this.rt(client, args) }, this.ctx.cwd).catch(() => undefined);
    return { health, runs: parseRuns(await this.rt(client, ["run", "list", "--json"]), root, project) };
  }

  /** Luuna's settings as they are now (read again each time, like /luuna-workflow does). */
  private settings(): { enabled: boolean; diagnostics: string[] } {
    try {
      const r = (this.deps.settings ?? loadSettings)(this.ctx);
      return { enabled: r.settings.workflow.enabled === true, diagnostics: (r.diagnostics ?? []).map(clean) };
    } catch (error) {
      return { enabled: false, diagnostics: [`could not read Luuna settings: ${clean(error instanceof Error ? error.message : String(error))}`] };
    }
  }

  async snapshot(): Promise<Snapshot> {
    const { host } = this.deps;
    const root = await host.root(this.ctx);
    const has = this.deps.hasStore ?? hasStore;
    const stores = { tickets: has(root, "tickets"), memory: has(root, "memory"), prompts: has(root, "prompts"), intent: has(root, "intent") };
    const [ready, queue, memory, prompts, runtime] = await Promise.all([
      stores.tickets ? this.lu(["tickets", "ready", "--respect-schedule", "--limit", String(READY_LIMIT + 1), "--json"]).then(parseReady) : {},
      stores.intent ? this.lu(["intent", "queue", "--json"]).then(parseQueue) : {},
      stores.memory ? this.lu(["memory", "status", "--json"]).then(parseMemoryStatus) : {},
      stores.prompts ? this.lu(["prompts", "query", "--json"]).then(parsePrompts) : {},
      this.runtimeSnapshot(root),
    ]);
    const settings = this.settings();
    return {
      root,
      bin: host.bin(),
      agent: host.agentName(),
      stores,
      ready,
      queue,
      memory,
      prompts,
      workflow: { enabled: settings.enabled, command: WORKFLOW_COMMAND, diagnostics: settings.diagnostics },
      ...(runtime ? { runtime } : {}),
      ...(runtime ? { warnings: [...(host.warnings?.() ?? [])] } : {}),
    };
  }

  /** Reads everything again; keeps the screens and reloads the shown ticket's details. */
  async load(): Promise<void> {
    const snap = await this.snapshot();
    this.data = { snap, details: this.data?.details ?? {}, search: this.data?.search, runDetails: this.data?.runDetails ?? {} };
    const top = current(this.nav).route;
    if (top.screen === "ticket") await this.loadDetails(top.id);
    if (top.screen === "run") await this.loadRun(top.id);
  }

  /** `lu run show <id>` and the run's latest events, as one text. */
  private async loadRun(id: string): Promise<void> {
    const client = this.client();
    const details = (this.data.runDetails ??= {});
    if (!client || client.problem) {
      details[id] = `The runtime is not available${client?.problem ? `: ${clean(client.problem)}` : ""}.`;
      return;
    }
    const [show, events] = await Promise.all([this.rt(client, ["run", "show", id]), this.rt(client, ["run", "events", id])]);
    const showText = show.code === 0 ? show.stdout.trim() || "(no output)" : `Could not show ${clean(id)}: ${failure(show)}`;
    let eventsText: string;
    if (events.code !== 0) eventsText = `Could not read events: ${failure(events)}`;
    else {
      const lines = events.stdout.trimEnd().split("\n").filter((l) => l.trim());
      const cut = lines.length - RUN_EVENTS_SHOWN;
      eventsText = (cut > 0 ? [`… ${cut} earlier events (lu run events ${id})`] : []).concat(lines.slice(-RUN_EVENTS_SHOWN)).join("\n") || "(no events)";
    }
    details[id] = clean(`${showText}\n\nLatest events\n${eventsText}`);
  }

  private async loadDetails(id: string): Promise<void> {
    const r = await this.lu(["tickets", "show-issue", id]);
    this.data.details[id] = r.code === 0 ? clean(r.stdout) : `Could not read ${clean(id)}: ${failure(r)}`;
  }

  /** After a write: refresh the prime section and footer, then the dashboard's own data. */
  private async afterWrite(): Promise<void> {
    await this.deps.host.refresh(this.ctx).catch(() => undefined);
    await this.load();
  }

  /** Refuses an id or name lu would read as a flag. */
  private flagLike(value: string): boolean {
    if (!looksLikeFlag(value)) return false;
    this.notify(`Refused: "${clean(value)}" starts with "-", so lu would read it as a flag.`, "error");
    return true;
  }

  private show(title: string, text: string): void {
    this.nav = navigate(this.nav, { type: "push", route: { screen: "text", title: clean(title), text: clean(text) } }).nav;
  }

  /**
   * Performs one action: navigation, or an effect. Returns false when the dashboard should close
   * (the user closed it, a workflow was started, or a prompt was inserted for review).
   */
  async act(action: Action): Promise<boolean> {
    const step = navigate(this.nav, action);
    this.nav = step.nav;
    const effect = step.effect;
    if (!effect) return true;
    const ui = this.ctx.ui;
    switch (effect.type) {
      case "close":
        return false;

      case "refresh":
        await this.deps.host.refresh(this.ctx).catch(() => undefined);
        await this.load();
        if (this.ctx.mode !== "tui") this.notify(statusText(this.data.snap));
        return true;

      case "open-ticket":
        if (this.flagLike(effect.id)) return true;
        await this.loadDetails(effect.id);
        this.nav = navigate(this.nav, { type: "push", route: { screen: "ticket", id: effect.id } }).nav;
        return true;

      case "open-run":
        if (this.flagLike(effect.id)) return true;
        await this.loadRun(effect.id);
        this.nav = navigate(this.nav, { type: "push", route: { screen: "run", id: effect.id } }).nav;
        return true;

      case "claim": {
        if (this.flagLike(effect.id)) return true;
        const agent = this.deps.host.agentName();
        if (isHumanIdentity(agent)) {
          this.notify(`Not claimed: the dashboard claims only as an agent, and the identity is ${agent}. Set --lu-agent to an agent: name.`, "error");
          return true;
        }
        const r = await this.lu(["tickets", "claim", effect.id, "--as", agent]);
        if (r.code !== 0) {
          this.notify(`Could not claim ${effect.id}: ${failure(r)}`, "error");
          return true;
        }
        this.notify(`Claimed ${effect.id} as ${agent}.`);
        await this.afterWrite();
        await this.loadDetails(effect.id);
        return true;
      }

      case "workflow": {
        if (this.flagLike(effect.id)) return true;
        const settings = this.settings();
        if (settings.diagnostics.length) this.notify(`Luuna settings have problems:\n${settings.diagnostics.join("\n")}`, "warning");
        if (!settings.enabled) {
          this.notify("Workflow commands are off in Luuna's settings (workflow.enabled is false), so the dashboard did not start one.", "warning");
          return true;
        }
        // Only expandPromptTemplates: with deliverAs Pi would send the command as plain text.
        // /luuna-workflow itself waits when the agent is busy.
        this.deps.pi.sendUserMessage(`/${WORKFLOW_COMMAND} ${effect.id}`, { expandPromptTemplates: true });
        return false;
      }

      case "close-ticket": {
        if (this.flagLike(effect.id)) return true;
        const reason = (await ui.input(`Close ${clean(effect.id)}: what was done?`, "the reason recorded on the ticket", this.dialog))?.trim();
        if (!reason) {
          this.notify(`${effect.id} was not closed.`);
          return true;
        }
        const sure = await ui.confirm(`Close ${clean(effect.id)}?`, `Marks the ticket closed with the reason "${clean(reason)}".`, this.dialog);
        if (!sure) {
          this.notify(`${effect.id} was not closed.`);
          return true;
        }
        const r = await this.lu(["tickets", "close", effect.id, `--reason=${reason}`]);
        if (r.code !== 0) {
          this.notify(`Could not close ${effect.id}: ${failure(r)}`, "error");
          return true;
        }
        this.notify(`Closed ${effect.id}.`);
        this.nav = popTo(this.nav, (route) => route.screen === "ticket" && route.id === effect.id);
        await this.afterWrite();
        return true;
      }

      case "open-queue": {
        const r = await this.lu(["intent", "queue"]);
        const head = `Decisions that wait for a person. Tickets are separate: ${readyLabel(this.data.snap)}.`;
        const text = r.code === 0 ? r.stdout.trim() || "(no output)" : `Could not read the intent queue: ${failure(r)}`;
        this.show("Intent queue", `${head}\n\n${text}`);
        return true;
      }

      case "memory-search": {
        const query = (await ui.input("Search project memory", "words to look for", this.dialog))?.trim();
        if (!query) return true;
        // "--" ends lu's options, so a query starting with "-" is searched for, not read as a flag.
        const found = parseMemorySearch(await this.lu(["memory", "search", "--json", "--", query]));
        if (found.error) {
          this.notify(`Memory search failed: ${found.error}`, "error");
          return true;
        }
        this.data.search = { query, matches: found.value ?? [] };
        this.nav = popTo(this.nav, (route) => route.screen === "matches");
        this.nav = navigate(this.nav, { type: "push", route: { screen: "matches" } }).nav;
        return true;
      }

      case "memory-file": {
        const input = (await ui.input("Records for a file", "path, e.g. src/index.ts", this.dialog))?.trim();
        if (!input) return true;
        const root = this.data.snap.root;
        const full = isAbsolute(input) ? input : resolve(this.ctx.cwd, input);
        const rel = relative(root, full);
        const path = rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : input;
        // --files=<path> keeps a path that starts with "-" a value.
        const r = await this.lu(["memory", "prime", "--full", "--records-only", `--files=${path}`]);
        const text = r.code === 0 ? r.stdout.trim() || `No records are anchored to ${path}.` : `Could not read records for ${path}: ${failure(r)}`;
        this.show(`Memory for ${path}`, text);
        return true;
      }

      case "insert-prompt": {
        if (this.flagLike(effect.name)) return true;
        const r = await this.lu(["prompts", "resolve", effect.name]);
        if (r.code !== 0) {
          this.notify(`Could not resolve prompt ${effect.name}: ${failure(r)}`, "error");
          return true;
        }
        const draft = typeof ui.getEditorText === "function" ? ui.getEditorText() : "";
        if (draft.trim()) {
          const replace = await ui.confirm("Replace the editor text?", `The editor already has a draft. Put prompt ${clean(effect.name)} in its place? Nothing is sent.`, this.dialog);
          if (!replace) {
            this.notify("The editor was left as it was.");
            return true;
          }
        }
        ui.setEditorText(stripFrontmatter(r.stdout));
        this.notify(`Prompt ${effect.name} is in the editor. Review it and send it yourself; nothing was sent.`);
        return false;
      }

      case "preview-prompt": {
        if (this.flagLike(effect.name)) return true;
        const r = await this.lu(["prompts", "resolve", effect.name]);
        this.show(`Prompt ${effect.name}`, r.code === 0 ? stripFrontmatter(r.stdout) : `Could not resolve prompt ${effect.name}: ${failure(r)}`);
        return true;
      }

      default:
        return true;
    }
  }
}

/**
 * The interactive overlay. Returns false when ctx.ui.custom() is not supported (it returns
 * undefined outside the terminal), so the caller can fall back to dialogs.
 */
export async function runPanel(session: DashboardSession): Promise<boolean> {
  const ctx = session.ctx;
  for (let first = true; ; first = false) {
    const result = await ctx.ui.custom<PanelResult | undefined>(
      (tui, theme, keybindings, done) =>
        createPanel({
          nav: session.nav,
          data: session.data,
          paint: theme,
          keys: keybindings,
          labels: keyLabels((id) => keybindings.getKeys(id)),
          height: () => Math.floor((tui.terminal?.rows || process.stdout.rows || 30) * 0.85),
          requestRender: () => tui.requestRender(),
          done,
        }),
      { overlay: true, overlayOptions: { anchor: "center", width: "80%", minWidth: 40, maxHeight: "90%" } },
    );
    if (result === undefined) return !first;
    session.nav = result.nav;
    if (!(await session.act(result.action))) return true;
  }
}

/** Select options for rows plus an exit option, all distinct (a row named "Back" gets a suffix). */
export function dialogOptions(rows: readonly Row[], exit: string): string[] {
  const options: string[] = [];
  rows.forEach((row, i) => {
    const text = row.detail ? `${row.label} · ${row.detail}` : row.label;
    options.push(text === exit || options.includes(text) ? `${text} (${i + 1})` : text);
  });
  return [...options, exit];
}

/** The dialog front end (RPC): each screen is a select; a cancelled or timed-out dialog closes it. */
export async function runDialogs(session: DashboardSession): Promise<void> {
  const ctx = session.ctx;
  session.notify(statusText(session.data.snap));
  for (;;) {
    const view = buildView(current(session.nav).route, session.data, PLAIN);
    if (!view.rows.length) {
      // A text screen: show it, then go back to the screen that opened it.
      session.notify(`${view.title}\n\n${view.body.join("\n")}`);
      if (!(await session.act({ type: "back" }))) return;
      continue;
    }
    const exit = session.nav.length > 1 ? "Back" : "Close";
    const options = dialogOptions(view.rows, exit);
    const title = view.summary ? `${view.title}\n${view.summary}` : view.title;
    const choice = await ctx.ui.select(title, options, session.dialog);
    if (choice === undefined) return;
    const index = options.indexOf(choice);
    const row = index < view.rows.length ? view.rows[index] : undefined;
    let action: Action = row ? row.action : { type: "back" };
    if (row?.keys?.length) {
      // A row with letter keys (a prompt: insert or preview) asks which, since dialogs have no keys.
      const verbs = [row.verb ?? "Open", ...row.keys.map((k) => k.label[0]!.toUpperCase() + k.label.slice(1))];
      const pick = await ctx.ui.select(row.label, [...verbs, "Back"], session.dialog);
      if (pick === undefined) return;
      const at = verbs.indexOf(pick);
      if (at < 0) continue;
      if (at > 0) action = row.keys[at - 1]!.action;
    }
    if (!(await session.act(action))) return;
  }
}
