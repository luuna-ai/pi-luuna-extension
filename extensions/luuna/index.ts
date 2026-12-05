/**
 * pi-luuna-extension: Luuna's tickets, memory, prompts and intent inside Pi, through the `lu`
 * CLI's local verbs. It never uses the Luuna runtime (127.0.0.1:4242) or the desktop app.
 *
 * What it adds to Pi:
 * - tools lu_tickets, lu_memory, lu_prompts, lu_intent (src/tools.ts)
 * - session context from `lu prime` + `lu intent prime --hook` as one system-prompt section
 * - guards: lu's own store guards on write/edit/bash, and a block on runtime verbs in bash
 * - project memory attached when the agent reads a file that has Atlas records
 * - a footer status and /luuna, /luuna-init, /luuna-sync, /luuna-prime commands
 * - lu_config and /luuna-config: read and audit the repository's Luuna configuration
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { basename } from "node:path";
import { harmless, luCalls } from "../../src/bash.ts";
import { gatherPrime, readyCount } from "../../src/context.ts";
import { denyReason, hookPayload, memoryForRead } from "../../src/guards.ts";
import { handshake, LocalVerbProbe, repoRoot, resolveLu, runLu } from "../../src/lu.ts";
import { registerConfigTool, registerLuTools } from "../../src/tools.ts";
import { auditConfig, formatReport } from "../../src/config.ts";

const STATUS_KEY = "luuna";
const SECTION = "luuna";

export default function luuna(pi: ExtensionAPI) {
  let bin: string | undefined;
  let problem: string | undefined = "not checked yet";
  let probe: LocalVerbProbe | undefined;
  let root: string | undefined;
  let prime = "";
  /** Set when a lu write may have changed what `lu prime` prints; refreshed before the next run. */
  let primeDirty = false;

  pi.registerFlag("lu-bin", { description: "Path to the lu binary (default: $LU_BIN, then PATH)", type: "string" });
  pi.registerFlag("lu-agent", { description: "Intent identity for agent writes (default agent:pi)", type: "string" });

  const agentName = () => {
    const v = pi.getFlag("lu-agent");
    return typeof v === "string" && v.trim() ? v.trim() : process.env.ROOTS_AGENT || "agent:pi";
  };

  async function refreshStatus(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    if (!bin) return ctx.ui.setStatus(STATUS_KEY, `luuna · ${problem}`);
    const r = root ?? ctx.cwd;
    const n = await readyCount(bin, r);
    const parts = ["luuna", basename(r)];
    parts.push(n === undefined ? "no tickets store" : `${n} ready`);
    parts.push("local");
    ctx.ui.setStatus(STATUS_KEY, parts.join(" · "));
  }

  async function refreshPrime(signal?: AbortSignal) {
    prime = bin && root ? await gatherPrime(bin, root, signal) : "";
  }

  registerLuTools(pi, {
    bin: () => ({ path: bin, problem }),
    agentName,
    afterWrite: (_root, ctx) => {
      primeDirty = true;
      return refreshStatus(ctx);
    },
  });

  registerConfigTool(pi);

  pi.on("session_start", async (_event, ctx) => {
    const flag = pi.getFlag("lu-bin");
    const found = resolveLu(typeof flag === "string" ? flag : undefined);
    root = await repoRoot(ctx.cwd);
    if (!found) {
      bin = undefined;
      problem = "lu not found (install Luuna, or set LU_BIN / --lu-bin)";
    } else {
      const hs = await handshake(found, root);
      bin = hs.ok ? found : undefined;
      problem = hs.problem;
      probe = hs.ok ? new LocalVerbProbe(found) : undefined;
    }
    await refreshPrime(ctx.signal);
    await refreshStatus(ctx);
  });

  pi.on("session_compact", async (_event, ctx) => {
    await refreshPrime(ctx.signal);
  });

  // One stable section: Pi only re-sends a section when its text changes.
  pi.on("before_agent_start", async (event, ctx) => {
    if (primeDirty) {
      primeDirty = false;
      await refreshPrime(ctx.signal);
    }
    if (prime) event.systemPromptOptions.sections[SECTION] = prime;
    else delete event.systemPromptOptions.sections[SECTION];
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!bin) return;
    const cwd = root ?? ctx.cwd;
    if (isToolCallEventType("bash", event)) {
      for (const words of luCalls(event.input.command)) {
        if (harmless(words)) continue;
        if (!(await probe!.isLocal(words, cwd))) {
          return {
            block: true,
            reason:
              `\`lu ${words.slice(0, 2).join(" ")}\` needs the Luuna runtime, which this Pi setup does not use. ` +
              "Use the lu_tickets, lu_memory, lu_prompts or lu_intent tools for local work; plans, runs, explore, " +
              "repos and publishing are not available here.",
          };
        }
      }
    }
    if (event.toolName === "read") return;
    const payload = hookPayload(event.toolName, event.input as Record<string, unknown>, cwd);
    if (!payload) return;
    const reason = await denyReason(bin, event.toolName, payload, cwd);
    if (reason) return { block: true, reason };
  });

  pi.on("tool_result", async (event, ctx) => {
    if (!bin || event.toolName !== "read" || event.isError) return;
    const cwd = root ?? ctx.cwd;
    const payload = hookPayload("read", event.input as Record<string, unknown>, cwd);
    if (!payload) return;
    const memory = await memoryForRead(bin, payload, cwd);
    if (!memory) return;
    return { content: [...event.content, { type: "text" as const, text: `\n\n${memory}` }] };
  });

  pi.registerCommand("luuna", {
    description: "Luuna status: lu binary, ready tickets, intent queue",
    handler: async (_args, ctx) => {
      if (!bin) return ctx.ui.notify(`luuna: ${problem}`, "warning");
      const r = root ?? ctx.cwd;
      const [ready, queue] = await Promise.all([
        runLu(bin, ["tickets", "ready"], { cwd: r }),
        runLu(bin, ["intent", "queue"], { cwd: r }),
      ]);
      ctx.ui.notify(
        [`lu: ${bin}`, `repo: ${r}`, "", ready.stdout.trim() || ready.stderr.trim(), "", queue.stdout.trim() || queue.stderr.trim()].join("\n"),
        "info",
      );
      await refreshStatus(ctx);
    },
  });

  pi.registerCommand("luuna-init", {
    description: "Create the Luuna stores (.luuna/missions, atlas, beacon, roots) in this repository",
    handler: async (_args, ctx) => {
      if (!bin) return ctx.ui.notify(`luuna: ${problem}`, "warning");
      const r = root ?? ctx.cwd;
      if (!(await ctx.ui.confirm("Create Luuna stores?", `In ${r}/.luuna/`))) return;
      const out: string[] = [];
      for (const g of ["tickets", "memory", "prompts", "intent"]) {
        const res = await runLu(bin, [g, "init"], { cwd: r });
        out.push(`${g}: ${res.code === 0 ? "ok" : (res.stdout + res.stderr).trim()}`);
      }
      ctx.ui.notify(out.join("\n"), "info");
      await refreshPrime();
      await refreshStatus(ctx);
    },
  });

  pi.registerCommand("luuna-sync", {
    description: "Commit .luuna/ changes (lu tickets/memory/prompts sync)",
    handler: async (_args, ctx) => {
      if (!bin) return ctx.ui.notify(`luuna: ${problem}`, "warning");
      const r = root ?? ctx.cwd;
      if (!(await ctx.ui.confirm("Commit Luuna changes?", "Stages and commits .luuna/ changes with git"))) return;
      const out: string[] = [];
      for (const g of ["tickets", "memory", "prompts"]) {
        const res = await runLu(bin, [g, "sync"], { cwd: r });
        out.push(`${g}: ${(res.stdout + res.stderr).trim().split("\n")[0] ?? ""}`);
      }
      ctx.ui.notify(out.join("\n"), "info");
    },
  });

  pi.registerCommand("luuna-prime", {
    description: "Reload Luuna context (lu prime) into the system prompt",
    handler: async (_args, ctx) => {
      await refreshPrime();
      await refreshStatus(ctx);
      ctx.ui.notify(prime ? `luuna: context reloaded (${prime.length} chars)` : "luuna: no context (no stores?)", "info");
    },
  });

  pi.registerCommand("luuna-config", {
    description: "Audit this repository's Luuna configuration (AGENTS.md, CLAUDE.md, stores, merge rules)",
    handler: async (_args, ctx) => {
      const report = auditConfig(root ?? (await repoRoot(ctx.cwd)));
      ctx.ui.notify(formatReport(report), report.findings.some((f) => f.severity === "warn") ? "warning" : "info");
    },
  });
}
