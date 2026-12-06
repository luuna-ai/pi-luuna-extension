/**
 * pi-luuna-extension: Luuna's tickets, memory, prompts and intent inside Pi, through the `lu`
 * CLI's local verbs, and in runtime mode through the Luuna runtime too. It never uses the desktop app.
 *
 * What it adds to Pi:
 * - tools lu_tickets, lu_memory, lu_prompts, lu_intent (src/tools.ts)
 * - session context from `lu prime` + `lu intent prime --hook` as one system-prompt section,
 *   reloaded from disk before every user turn
 * - guards: lu's own store guards on write/edit/bash, and in bash a block on runtime verbs and on
 *   store writes that bypass the lu_* tools
 * - project memory attached when the agent reads a file that has Atlas records
 * - a footer status, and commands: /luuna (src/dashboard.ts), /luuna-init (src/init.ts),
 *   /luuna-workflow (src/workflow.ts), and /luuna-sync, /luuna-prime, /luuna-prompt,
 *   /luuna-memory, /luuna-repos, /luuna-config (src/commands.ts)
 * - lu_config and /luuna-config: read and audit the repository's Luuna configuration
 *
 * Runtime mode (docs/runtime-mode.md): when the `mode` setting allows it and `lu health` answers ok,
 * the session also drives the Luuna runtime: allowlisted runtime verbs pass the bash guard (verbs a
 * person must confirm go through lu_runtime), a watcher polls the runs, the footer shows the runtime
 * build and the run count, and the context carries the runtime workflow and preflight warnings.
 * Local mode is unchanged.
 *
 * Nothing runs lu until Pi trusts the project: an untrusted checkout gets no handshake, no
 * context, no guards and no lu_* tool calls.
 */
import { getAgentDir, isToolCallEventType, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { harmless, luCalls } from "../../src/bash.ts";
import { registerCommands } from "../../src/commands.ts";
import { gatherPrime, readyCount } from "../../src/context.ts";
import { registerDashboard } from "../../src/dashboard.ts";
import { denyReason, hookPayload, memoryForRead } from "../../src/guards.ts";
import type { LuunaHost } from "../../src/host.ts";
import { registerInit } from "../../src/init.ts";
import { handshake, LocalVerbProbe, type LuResult, RepoLock, resolveLu, runLu } from "../../src/lu.ts";
import { registerConfigTool, registerLuTools, type ToolEnv } from "../../src/tools.ts";
import { type Group, ruleFor, VERBS } from "../../src/verbs.ts";
import { registerWorkflow } from "../../src/workflow.ts";
import { hasStore, workspace, type Workspace } from "../../src/workspace.ts";
import { preflight, resolveMode, type Mode } from "../../src/mode.ts";
import { createRuntimeClient, runtimeRule, type RuntimeClient, type RuntimeHealth } from "../../src/runtime-client.ts";
import { createRuntimeWatch, registerRunEntryRenderer, registerRunsCommand, resolveProjectId } from "../../src/runtime-watch.ts";
import { registerShipCommand } from "../../src/runtime-workflow.ts";
import { registerRuntimeTools } from "../../src/runtime-tools.ts";
import { DEFAULT_SETTINGS, loadSettings } from "../../src/settings.ts";
import { createAutonomy, loadOrchestrator, registerAutonomyCommands, type Autonomy } from "../../src/autonomy.ts";
import { classify, createSentinel, readSentinelLedger, type Sentinel } from "../../src/sentinel.ts";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** This extension's repository root and version, for sentinel tickets about the extension itself. */
const EXTENSION_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXTENSION_VERSION = (() => {
  try {
    return String(JSON.parse(readFileSync(join(EXTENSION_ROOT, "package.json"), "utf8")).version ?? "unknown");
  } catch {
    return "unknown";
  }
})();
import { readState as readCoachState, registerCoach, summaryLine as coachSummary } from "../../src/coach.ts";

const STATUS_KEY = "luuna";
const SECTION = "luuna";
const ORCHESTRATOR_SECTION = "luuna-orchestrator";
const UNTRUSTED = "project not trusted (trust this project in Pi to enable its Luuna stores)";
const AGENT_ID = /^agent:[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The Pi extension factory. Pi loads only this default export. */
export default function luuna(pi: ExtensionAPI): void {
  createLuuna(pi);
}

/** Registers everything on `pi` and returns the host the feature modules get, so tests can drive it. */
const RUNTIME_TOOL = "lu_runtime";

export function createLuuna(pi: ExtensionAPI, options: { runtimeBin?: string } = {}): LuunaHost {
  /** The resolved lu binary; usable only once the handshake has set `client`. */
  let bin: string | undefined;
  /** Set only when the project is trusted and lu passed the handshake. */
  let client: LocalVerbProbe | undefined;
  let problem: string | undefined = "not checked yet";
  let cached: { cwd: string; result: Promise<Workspace> } | undefined;
  const lock = new RepoLock();
  /** Runtime mode state, reset in every session_start. */
  let mode: Mode = "local";
  let runtime: RuntimeClient | undefined;
  let health: RuntimeHealth | undefined;
  let warnings: string[] = [];
  let autonomy: "full" | "supervised" = DEFAULT_SETTINGS.autonomy ?? "full";
  let approver: string | undefined;
  /** Created once the host exists (below); started in session_start, stopped in session_shutdown. */
  let watch: ReturnType<typeof createRuntimeWatch> | undefined;
  /** Set when the `mode` setting wanted the runtime but `lu health` (which never starts it) found it down. */
  let runtimeDown: string | undefined;
  /** lu_runtime is registered on first use of runtime mode and is active only in runtime mode. */
  let runtimeToolRegistered = false;
  /** The runtime project id of this session (runtime mode). */
  let projectId: string | undefined;
  /** The autonomy mirror, gate, kill switch and /luuna-today (src/autonomy.ts). */
  let autonomyCtl: Autonomy | undefined;
  /** Files pain points as tickets (src/sentinel.ts); one per runtime session. */
  let sentinel: Sentinel | undefined;
  /** The luuna-orchestrator skill section, once loaded (/luuna-orchestrator or autoload). */
  let orchestrator: string | undefined;

  pi.registerFlag("lu-bin", { description: "Path to lu (default: $LU_BIN, then PATH)", type: "string" });
  pi.registerFlag("lu-agent", { description: "Agent identity for claims and Intent (default agent:pi)", type: "string" });

  function project(cwd: string) {
    if (cached?.cwd !== cwd) cached = { cwd, result: workspace(cwd) };
    return cached.result;
  }

  /** The session's agent identity. Throws when the configured one is not agent:<name>. */
  function agentName(): string {
    const flag = pi.getFlag("lu-agent");
    const [source, raw] =
      typeof flag === "string" && flag.trim() ? ["--lu-agent", flag]
      : process.env.LUUNA_ROOTS_AGENT ? ["LUUNA_ROOTS_AGENT", process.env.LUUNA_ROOTS_AGENT]
      : process.env.ROOTS_AGENT ? ["ROOTS_AGENT", process.env.ROOTS_AGENT]
      : ["default", "agent:pi"];
    const value = raw.trim();
    if (!AGENT_ID.test(value)) {
      throw new Error(`The Luuna identity from ${source} (${JSON.stringify(value)}) is not agent:<name>. Set --lu-agent to one, for example agent:pi.`);
    }
    return value;
  }

  function identityProblem(): string | undefined {
    try {
      agentName();
      return undefined;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  async function status(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    if (!ctx.isProjectTrusted()) return ctx.ui.setStatus(STATUS_KEY, "luuna · project untrusted");
    if (!client) return ctx.ui.setStatus(STATUS_KEY, `luuna · ${problem}`);
    const { root } = await project(ctx.cwd);
    const count = await readyCount(client, root);
    const availability = hasStore(root, "tickets") ? "tickets unavailable" : "no tickets store";
    const summary = count === undefined ? availability : `${count > 50 ? "50+" : count} ready`;
    if (mode === "runtime") {
      // The watcher re-reads health on its polls: a rebuilt, restarted runtime shows its new build.
      const hash = (watch?.watcher.health().build ?? health?.build_identity ?? "").replace(/^sha256:/, "").slice(0, 8) || "unknown";
      const all = watch?.watcher.active().length ?? 0;
      const runs = watch?.watcher.executing().length ?? 0;
      const waiting = all - runs;
      // "luuna ◆ runtime 8aca80f1 · ◐ 1 · ◌ 2 · 3 ready · ⚠ 2": icons as in the watcher widget; ⚠ only with warnings.
      const warn = warnings.length ? ` · ⚠ ${warnings.length}` : "";
      return ctx.ui.setStatus(STATUS_KEY, `luuna ◆ runtime ${hash} · ◐ ${runs} · ◌ ${waiting} · ${summary}${warn}`);
    }
    ctx.ui.setStatus(STATUS_KEY, `luuna · ${basename(root)} · ${summary} · local${runtimeDown ? ` · ${runtimeDown}` : ""}`);
  }

  async function prime(ctx: ExtensionContext) {
    if (!client || !ctx.isProjectTrusted()) return "";
    const base = await gatherPrime(client, (await project(ctx.cwd)).root, ctx.signal);
    return mode === "runtime" ? [base, runtimeSection()].filter(Boolean).join("\n\n") : base;
  }

  function runtimeSection(): string {
    const approve = autonomy === "full"
      ? `3. lu approve-policy <plan>. If refused, fix what the failed rules name and re-scout, or approve by delegation${approver ? ` (--approved-by ${approver})` : ""}. Never stop to ask the person.`
      : "3. lu approve-policy <plan>; if refused, a person approves the plan in lu_runtime.";
    const level = autonomyCtl?.level();
    const paused = autonomyCtl?.paused();
    const lines = [
      `Runtime mode (autonomy ${autonomy}): drive the Luuna runtime through lu_runtime; its writer implements, not you.`,
      "1. lu tickets adopt <issue>  2. lu scout <ticket> --timeout <s>",
      approve,
      "4. Follow the run (lu_runtime follow); the runtime validates, reviews, repairs and opens the PR. The developer merges.",
      "5. File every refusal, stall or surprise with lu_runtime dogfood. /luuna-ship <id> starts it all; /luuna-runs lists runs. Details: the luuna-runtime skill.",
    ];
    if (level) {
      lines.push(`Autonomy level ${level}${autonomyCtl?.runtimeOwned() ? " (runtime-owned)" : ""}: off and ask are read-only; propose may adopt, scout and create plans; run drives within the caps. lu_runtime refuses what the level does not allow.`);
    }
    if (paused) lines.push(`Autonomy is PAUSED (${paused.reason}). Start nothing; only the owner resumes it with /luuna-resume.`);
    if (warnings.length) lines.push("Preflight warnings:", ...warnings.map((w) => `- ${w}`));
    return lines.join("\n");
  }

  const env: ToolEnv = { client: () => ({ lu: client, problem }), workspace: project, lock, agentName, afterWrite: status };
  registerLuTools(pi, env);
  registerConfigTool(pi, project);
  registerCommands(pi, env, prime);

  pi.on("session_start", async (_event, ctx) => {
    cached = undefined;
    client = undefined;
    watch?.stop();
    mode = "local";
    runtime = undefined;
    health = undefined;
    warnings = [];
    runtimeDown = undefined;
    projectId = undefined;
    sentinel = undefined;
    orchestrator = undefined;
    const flag = pi.getFlag("lu-bin");
    bin = resolveLu(typeof flag === "string" ? flag : undefined);
    if (!bin) problem = "lu not found (install Luuna, or set LU_BIN / --lu-bin)";
    else if (!ctx.isProjectTrusted()) problem = UNTRUSTED;
    else {
      const result = await handshake(bin, (await project(ctx.cwd)).root);
      if (result.ok) {
        client = new LocalVerbProbe(bin);
        problem = undefined;
      } else problem = result.problem ?? "lu unavailable";
    }
    if (client && bin) await startRuntime(ctx, bin);
    else setRuntimeTool(false);
    await status(ctx);
  });

  pi.on("session_shutdown", async () => {
    watch?.stop();
  });

  /** Resolve the mode for a trusted session with a working lu, and start the runtime side when it is on. */
  async function startRuntime(ctx: ExtensionContext, luBin: string) {
    const loaded = loadSettings(ctx);
    const { settings } = loaded;
    autonomy = settings.autonomy ?? "full";
    approver = settings.approver;
    const setting = settings.mode ?? "auto";
    if (setting === "local") return setRuntimeTool(false);
    const root = (await project(ctx.cwd)).root;
    const rt = createRuntimeClient({ cwd: root, luBin: options.runtimeBin ?? luBin });
    // health() probes with LUUNA_NO_AUTO_START=1 and a 5 s timeout: opening a session never starts the runtime.
    const h = rt.problem ? { error: rt.problem } : await rt.health(ctx.signal).catch((e) => ({ error: String(e) }));
    if (resolveMode(setting, h).mode !== "runtime" || "error" in h) {
      runtimeDown = rt.problem ? `runtime unavailable: ${rt.problem}` : "runtime down — start it with `just lu-start`";
      if (ctx.hasUI) ctx.ui.notify(`Luuna: ${runtimeDown}; this session uses local mode.`, "warning");
      // mode "runtime": keep lu_runtime so the model gets an actionable error instead of a missing tool.
      return setRuntimeTool(setting === "runtime");
    }
    setRuntimeTool(true);
    mode = "runtime";
    runtime = rt;
    health = h;
    projectId = await resolveProjectId(rt, ctx.cwd, ctx.signal).catch(() => undefined);
    warnings = await preflight(rt, root, { health: h, project: projectId }).catch(() => []);
    sentinel = createSentinel({
      client: rt, cwd: root, project: projectId, localLu: luBin, buildHash: h.build_identity,
      localCwd: { "pi-luuna-extension": EXTENSION_ROOT }, extensionVersion: EXTENSION_VERSION, maxPerHour: loaded.sentinel?.maxPerHour,
    });
    await autonomyCtl?.load(loaded, ctx).catch(() => {});
    // The level decides the v0.4 projection the rest of the extension uses: only "run" is full.
    if (autonomyCtl) autonomy = autonomyCtl.level() === "run" ? "full" : "supervised";
    watch?.start(ctx);
    if (loaded.orchestrator?.autoload !== false) {
      const o = await loadOrchestrator(luBin, root).catch((e) => ({ problem: String(e), text: undefined }));
      orchestrator = o.text;
    }
  }

  /** Register lu_runtime the first time it is wanted, and keep it active only while wanted (Pi registers tools after load). */
  function setRuntimeTool(on: boolean) {
    if (on && !runtimeToolRegistered) {
      registerRuntimeTools(pi, {
        client: () => host.runtime!(),
        agentName,
        humanName: () => approver,
        autonomy: () => autonomy,
        onDelegated: (plan, note) => watch?.watcher.noteDelegation(plan, note),
        gate: (args, ctx) => autonomyCtl?.gate(args, ctx) ?? Promise.resolve({ ok: true as const }),
        sentinel: () => sentinel,
        recent: () => {
          // The newest active run the watcher knows: executing first, then waiting.
          const r = watch?.watcher.active().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
          return r ? { run: r.id, ticket: r.ticket, plan: r.plan, project: projectId, ...(/^scouting-/.test(r.id) ? { scouting: r.id } : {}) } : { project: projectId };
        },
        downReason: () => (runtimeDown ? `${runtimeDown}, then start a new Pi session` : undefined),
      });
      runtimeToolRegistered = true;
    }
    if (!runtimeToolRegistered) return;
    const active = pi.getActiveTools?.() ?? [];
    const has = active.includes(RUNTIME_TOOL);
    if (on && !has) pi.setActiveTools([...active, RUNTIME_TOOL]);
    else if (!on && has) pi.setActiveTools(active.filter((n) => n !== RUNTIME_TOOL));
  }

  // Reload from disk for every user turn, including the first turn after compaction.
  // Another Pi session or Luuna itself may have changed the work between turns.
  pi.on("before_agent_start", async (event, ctx) => {
    const [context] = await Promise.all([prime(ctx), status(ctx)]);
    if (context) event.systemPromptOptions.sections[SECTION] = context;
    else delete event.systemPromptOptions.sections[SECTION];
    if (orchestrator && client && ctx.isProjectTrusted()) event.systemPromptOptions.sections[ORCHESTRATOR_SECTION] = orchestrator;
    else delete event.systemPromptOptions.sections[ORCHESTRATOR_SECTION];
  });

  // Pain points become tickets (sentinel), and /luuna-today learns approvals and refusals.
  pi.on("tool_result", async (event, ctx) => {
    try {
      sentinel?.observe({ ...event, type: "tool_result" });
    } catch {
      /* never break the session */
    }
    if (event.toolName !== RUNTIME_TOOL || !autonomyCtl) return;
    const d = (event.details ?? {}) as Record<string, any>;
    const args: string[] = Array.isArray(d.args) ? d.args : [];
    const plan = args[0] === "plan" ? args[2] : args[1];
    if (d.approvedBy === "policy") autonomyCtl.note("policy", String(plan ?? "?"));
    else if (typeof d.delegated === "string") autonomyCtl.note("delegated", String(plan ?? "?"), d.delegated);
    else if (event.isError && (args[0] === "approve-policy" || d.needs === "approver" || d.policy !== undefined)) {
      autonomyCtl.note("refused", String(plan ?? "?"), "the policy refused it");
    }
    void ctx;
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isToolCallEventType("bash", event)) {
      const calls = luCalls(event.input.command);
      const root = calls.length ? (await project(ctx.cwd)).root : ctx.cwd;
      for (const words of calls) {
        if (words.length === 0 || words[0] === "--component-verb") {
          return { block: true, reason: "Use /luuna for local status and the lu_* tools for repository work." };
        }
        if (words[0] === "autonomy") {
          return { block: true, reason: "`lu autonomy` (pause, resume, level) is the owner's: they type /luuna-pause or /luuna-resume. The agent never changes autonomy." };
        }
        if (harmless(words)) continue;
        if (!client || !ctx.isProjectTrusted()) {
          return { block: true, reason: `Luuna is unavailable in this Pi session: ${host.blocked(ctx) ?? problem ?? "lu not available"}.` };
        }
        if (mode === "runtime") {
          const rule = runtimeRule(words);
          if (rule?.forbidden) return { block: true, reason: `\`lu ${words.slice(0, 2).join(" ")}\` is forbidden for the agent: ${rule.forbidden}` };
          if (rule?.human === "confirm") {
            const how = autonomy === "full" ? "it runs there under the full-autonomy rules (plan approve uses the plan's hash and the configured approver)" : "it asks a person to confirm";
            return { block: true, reason: `Call \`lu ${words.slice(0, 2).join(" ")}\` through the lu_runtime tool, not bash: ${how}.` };
          }
          if (rule) continue;
        }
        if (!(await client.isLocal(words, root))) {
          return {
            block: true,
            reason:
              `\`lu ${words.slice(0, 2).join(" ")}\` needs the Luuna runtime, which this Pi setup does not use. ` +
              "Use the lu_tickets, lu_memory, lu_prompts or lu_intent tools for local work; plans, runs, explore, " +
              "repos and publishing are not available here.",
          };
        }
        const [group, verb] = words;
        if (group === "prime") continue;
        const rule = group && verb && Object.hasOwn(VERBS, group) ? ruleFor(group as Group, verb, words.slice(2)) : undefined;
        if (!rule || rule.writes || !hasStore(root, group as Group)) {
          return { block: true, reason: "Use the repository's lu_* tools for local work and /luuna-sync to commit stores." };
        }
      }
    }
    if (!client || !ctx.isProjectTrusted() || event.toolName === "read") return;
    const payload = hookPayload(event.toolName, event.input as Record<string, unknown>, ctx.cwd);
    if (!payload) return;
    const { root } = await project(ctx.cwd);
    const reason = await denyReason(client, event.toolName, payload, root, ctx.signal);
    if (reason) return { block: true, reason };
  });

  pi.on("tool_result", async (event, ctx) => {
    if (!client || !ctx.isProjectTrusted() || event.toolName !== "read" || event.isError) return;
    const { root } = await project(ctx.cwd);
    if (!hasStore(root, "memory")) return;
    const payload = hookPayload("read", event.input as Record<string, unknown>, ctx.cwd);
    if (!payload) return;
    const memory = await memoryForRead(client, payload, root, ctx.signal);
    if (memory) return { content: [...event.content, { type: "text" as const, text: "\n\n" + memory }] };
  });

  const refused = (stderr: string): LuResult => ({ code: 126, stdout: "", stderr, timedOut: false });

  // The contract feature modules see (src/host.ts). Keep these members when changing this file.
  const host: LuunaHost = {
    bin: () => (client ? bin : undefined),
    problem: () => (client ? undefined : problem),
    blocked: (ctx) => {
      if (!ctx.isProjectTrusted()) return UNTRUSTED;
      if (!client) return problem ?? "lu not available";
      return identityProblem();
    },
    root: async (ctx) => (await project(ctx.cwd)).root,
    agentName,
    run: async (ctx, args, opts = {}) => {
      const why = host.blocked(ctx);
      if (why || !client || !bin) return refused(why ?? "lu not available");
      if (args.length === 0 || args[0]!.startsWith("-")) return refused("Name a lu verb, for example tickets ready.");
      if (args[0] === "autonomy") return refused("`lu autonomy` is the owner's (/luuna-pause, /luuna-resume).");
      const ws = await project(ctx.cwd);
      if (mode === "runtime" && runtime) {
        const rule = runtimeRule([...args]);
        if (rule?.forbidden) return refused(`\`lu ${args.slice(0, 2).join(" ")}\` is forbidden for the agent: ${rule.forbidden}`);
        if (rule?.human === "confirm") return refused(`Call \`lu ${args.slice(0, 2).join(" ")}\` through the lu_runtime tool.`);
        if (rule) {
          const r = await runtime.run([...args], { signal: opts.signal, timeoutMs: opts.timeoutMs });
          return { code: r.code, stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut ?? false };
        }
      }
      if (!(await client.isLocal(args, ws.root))) {
        return refused(`\`lu ${args.slice(0, 2).join(" ")}\` needs the Luuna runtime, which this extension never uses.`);
      }
      const path = bin;
      const go = () => runLu(path, args, { cwd: ws.root, stdin: opts.stdin, signal: opts.signal, timeoutMs: opts.timeoutMs, agent: agentName() });
      // Serialise anything that may write with the lu_* tools' writes to the same checkout.
      const [group, verb] = args;
      const rule = verb && Object.hasOwn(VERBS, group!) ? ruleFor(group as Group, verb, args.slice(2)) : undefined;
      const readOnly = group === "prime" || (rule !== undefined && !rule.writes);
      return readOnly ? go() : lock.run(ws.commonDir ?? ws.root, go);
    },
    // The context section reloads before every turn, so a refresh only has to redraw the footer.
    refresh: (ctx) => status(ctx),
    mode: () => mode,
    runtime: () => (mode === "runtime" ? runtime : undefined),
    warnings: () => warnings,
  };

  autonomyCtl = createAutonomy({
    approver: () => approver,
    client: () => host.runtime?.(),
    project: () => projectId,
    bin: () => (mode === "runtime" ? runtime?.bin : undefined),
    fileTicket: async (t) => {
      // dogfood plus the area: runtime when the failed cycles read as the runtime's, else pi-extension.
      const runtimeFault = classify(t.output, "autonomy") === "luuna";
      const labels = ["dogfood", runtimeFault ? "runtime" : "pi-extension"];
      const r = await sentinel?.file({ title: t.title, output: t.output, source: "autonomy", ownerHint: runtimeFault ? "luuna" : "pi-luuna-extension", labels });
      return r?.ticket;
    },
    sentinelToday: () => {
      // Local day, like the rest of /luuna-today (the ledger's own day filter is UTC).
      const today = new Date().toDateString();
      return readSentinelLedger()
        .filter((r) => (r.action === "filed" || r.action === "deferred") && new Date(r.at).toDateString() === today)
        .map((r) => ({ ticket: r.ticket, project: r.project, owner: r.owner, title: r.title, labels: r.labels, action: r.action }));
    },
    coachDigest: () => {
      const l = readCoachState(getAgentDir()).latest;
      return l ? `${l.at.slice(0, 10)} ${coachSummary(l)}` : undefined;
    },
  });
  registerAutonomyCommands(pi, () => autonomyCtl);
  pi.registerCommand("luuna-orchestrator", {
    description: "Load the luuna-orchestrator skill (from Luuna's prompt store) and the orchestrator memory into this session",
    handler: async (_args, ctx) => {
      const why = host.blocked(ctx);
      if (why || !bin) return ctx.hasUI ? ctx.ui.notify(`Luuna: ${why ?? "lu not available"}`, "warning") : undefined;
      const o = await loadOrchestrator(options.runtimeBin ?? bin, await host.root(ctx));
      if (o.text) orchestrator = o.text;
      if (ctx.hasUI) ctx.ui.notify(o.text ? `Luuna orchestrator loaded (${o.text.length} chars); it is in the context from the next turn.` : `Luuna orchestrator not loaded: ${o.problem}`, o.text ? "info" : "warning");
    },
  });
  registerCoach(pi, {
    agentDir: getAgentDir(),
    settings: (ctx) => ({ enabled: loadSettings(ctx).coach?.enabled ?? true }),
    notify: (ctx, text, level) => (autonomyCtl ? autonomyCtl.notify(ctx, text, level) : ctx.ui.notify(text, level)),
    fileGap: async (g) => {
      await sentinel?.file({ title: g.gap, output: `${g.evidence}\n\nSuggestion: ${g.suggestion}`, source: "coach", ownerHint: g.owner, labels: ["coach"] });
    },
  });

  // The watcher redraws the footer (the only status line) when the run counts change, and feeds the
  // failure streak: a workflow this session saw start that leaves the active set is a finished cycle.
  watch = createRuntimeWatch(pi, host, (ctx) => {
    void status(ctx).catch(() => {});
    try {
      if (watch) autonomyCtl?.observe(watch.watcher.active(), ctx);
    } catch {
      /* best effort */
    }
  }, (ctx, text, level) => (autonomyCtl ? autonomyCtl.notify(ctx, text, level) : ctx.ui.notify(text, level)), (ev) => sentinel?.observe({ type: "runtime", ...ev }));
  registerDashboard(pi, host, () => host.runtime!());
  registerInit(pi, host);
  registerWorkflow(pi, host);
  registerRunEntryRenderer(pi);
  // lu_runtime is registered in session_start, only when the session uses (or is set to) runtime mode.
  registerShipCommand(pi, { client: () => host.runtime!(), autonomy: () => autonomy, approver: () => approver });
  registerRunsCommand(pi, host);
  return host;
}
