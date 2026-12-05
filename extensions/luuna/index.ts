/**
 * pi-luuna-extension: Luuna's tickets, memory, prompts and intent inside Pi, through the `lu`
 * CLI's local verbs. It never uses the Luuna runtime (127.0.0.1:4242) or the desktop app.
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
 * Nothing runs lu until Pi trusts the project: an untrusted checkout gets no handshake, no
 * context, no guards and no lu_* tool calls.
 */
import { isToolCallEventType, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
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

const STATUS_KEY = "luuna";
const SECTION = "luuna";
const UNTRUSTED = "project not trusted (trust this project in Pi to enable its Luuna stores)";
const AGENT_ID = /^agent:[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The Pi extension factory. Pi loads only this default export. */
export default function luuna(pi: ExtensionAPI): void {
  createLuuna(pi);
}

/** Registers everything on `pi` and returns the host the feature modules get, so tests can drive it. */
export function createLuuna(pi: ExtensionAPI): LuunaHost {
  /** The resolved lu binary; usable only once the handshake has set `client`. */
  let bin: string | undefined;
  /** Set only when the project is trusted and lu passed the handshake. */
  let client: LocalVerbProbe | undefined;
  let problem: string | undefined = "not checked yet";
  let cached: { cwd: string; result: Promise<Workspace> } | undefined;
  const lock = new RepoLock();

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
    ctx.ui.setStatus(STATUS_KEY, `luuna · ${basename(root)} · ${summary} · local`);
  }

  async function prime(ctx: ExtensionContext) {
    if (!client || !ctx.isProjectTrusted()) return "";
    return gatherPrime(client, (await project(ctx.cwd)).root, ctx.signal);
  }

  const env: ToolEnv = { client: () => ({ lu: client, problem }), workspace: project, lock, agentName, afterWrite: status };
  registerLuTools(pi, env);
  registerConfigTool(pi, project);
  registerCommands(pi, env, prime);

  pi.on("session_start", async (_event, ctx) => {
    cached = undefined;
    client = undefined;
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
    await status(ctx);
  });

  // Reload from disk for every user turn, including the first turn after compaction.
  // Another Pi session or Luuna itself may have changed the work between turns.
  pi.on("before_agent_start", async (event, ctx) => {
    const [context] = await Promise.all([prime(ctx), status(ctx)]);
    if (context) event.systemPromptOptions.sections[SECTION] = context;
    else delete event.systemPromptOptions.sections[SECTION];
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isToolCallEventType("bash", event)) {
      const calls = luCalls(event.input.command);
      const root = calls.length ? (await project(ctx.cwd)).root : ctx.cwd;
      for (const words of calls) {
        if (words.length === 0 || words[0] === "--component-verb") {
          return { block: true, reason: "Use /luuna for local status and the lu_* tools for repository work." };
        }
        if (harmless(words)) continue;
        if (!client || !ctx.isProjectTrusted()) {
          return { block: true, reason: `Luuna is unavailable in this Pi session: ${host.blocked(ctx) ?? problem ?? "lu not available"}.` };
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
      const ws = await project(ctx.cwd);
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
  };

  registerDashboard(pi, host);
  registerInit(pi, host);
  registerWorkflow(pi, host);
  return host;
}
