import { isToolCallEventType, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { harmless, luCalls } from "../../src/bash.ts";
import { registerCommands } from "../../src/commands.ts";
import { gatherPrime, readyCount } from "../../src/context.ts";
import { denyReason, hookPayload, memoryForRead } from "../../src/guards.ts";
import { handshake, LocalVerbProbe, RepoLock, resolveLu } from "../../src/lu.ts";
import { registerLuTools, type ToolEnv } from "../../src/tools.ts";
import { type Group, ruleFor, VERBS } from "../../src/verbs.ts";
import { hasStore, workspace, type Workspace } from "../../src/workspace.ts";

export default function luuna(pi: ExtensionAPI) {
  let bin: string | undefined;
  let client: LocalVerbProbe | undefined;
  let problem = "not checked yet";
  let cached: { cwd: string; result: Promise<Workspace> } | undefined;

  pi.registerFlag("lu-bin", { description: "Path to lu (default: $LU_BIN, then PATH)", type: "string" });
  pi.registerFlag("lu-agent", { description: "Agent identity for claims and Intent (default agent:pi)", type: "string" });

  function project(cwd: string) {
    if (cached?.cwd !== cwd) cached = { cwd, result: workspace(cwd) };
    return cached.result;
  }

  function agentName() {
    const value = pi.getFlag("lu-agent") || process.env.LUUNA_ROOTS_AGENT || process.env.ROOTS_AGENT || "agent:pi";
    if (typeof value !== "string" || !/^agent:[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) {
      throw new Error("Set --lu-agent to an agent:<name> identity, for example agent:pi.");
    }
    return value;
  }

  async function status(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    if (!ctx.isProjectTrusted()) return ctx.ui.setStatus("luuna", "luuna · project untrusted");
    if (!client) return ctx.ui.setStatus("luuna", `luuna · ${problem}`);
    const { root } = await project(ctx.cwd);
    const count = await readyCount(client, root);
    const availability = hasStore(root, "tickets") ? "tickets unavailable" : "no tickets store";
    const summary = count === undefined ? availability : `${count > 50 ? "50+" : count} ready`;
    ctx.ui.setStatus("luuna", `luuna · ${basename(root)} · ${summary} · local`);
  }

  async function prime(ctx: ExtensionContext) {
    if (!client || !ctx.isProjectTrusted()) return "";
    return gatherPrime(client, (await project(ctx.cwd)).root, ctx.signal);
  }

  const env: ToolEnv = { client: () => ({ lu: client, problem }), workspace: project, lock: new RepoLock(), agentName, afterWrite: status };
  registerLuTools(pi, env);
  registerCommands(pi, env, () => bin, prime);

  pi.on("session_start", async (_event, ctx) => {
    cached = undefined;
    client = undefined;
    const flag = pi.getFlag("lu-bin");
    bin = resolveLu(typeof flag === "string" ? flag : undefined);
    problem = "lu not found (install Luuna, or set LU_BIN / --lu-bin)";
    if (bin && ctx.isProjectTrusted()) {
      const result = await handshake(bin, (await project(ctx.cwd)).root);
      if (result.ok) client = new LocalVerbProbe(bin);
      else problem = result.problem ?? "lu unavailable";
    }
    await status(ctx);
  });

  // Reload from disk for every user turn, including the first turn after compaction.
  // Another Pi session or Luuna itself may have changed the work between turns.
  pi.on("before_agent_start", async (event, ctx) => {
    const [context] = await Promise.all([prime(ctx), status(ctx)]);
    if (context) event.systemPromptOptions.sections.luuna = context;
    else delete event.systemPromptOptions.sections.luuna;
  });

  pi.on("tool_call", async (event, ctx) => {
    const { root } = await project(ctx.cwd);
    if (isToolCallEventType("bash", event)) {
      for (const words of luCalls(event.input.command)) {
        if (words.length === 0 || words[0] === "--component-verb") {
          return { block: true, reason: "Use /luuna for local status and the lu_* tools for repository work." };
        }
        if (harmless(words)) continue;
        if (!client || !ctx.isProjectTrusted()) return { block: true, reason: "Luuna is unavailable in this Pi session." };
        if (!await client.isLocal(words, root)) {
          return { block: true, reason: `lu ${words.slice(0, 2).join(" ")} needs the Luuna runtime. Use the lu_* tools for local work.` };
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
}
