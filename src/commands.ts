/**
 * The extension's own small slash commands: /luuna-sync, /luuna-prime, /luuna-prompt,
 * /luuna-memory, /luuna-repos and /luuna-config. /luuna (src/dashboard.ts), /luuna-init
 * (src/init.ts) and /luuna-workflow (src/workflow.ts) live in their own modules.
 *
 * No command here may be named after a prompt template in prompts/ (luuna-next, luuna-ticket,
 * luuna-expert, luuna-agent, luuna-learn, luuna-setup): a command shadows the template of the same name.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { truncateHead } from "@earendil-works/pi-coding-agent";
import { delimiter } from "node:path";
import { auditConfig, formatReport } from "./config.ts";
import type { LocalVerbProbe } from "./lu.ts";
import { failed, type ToolEnv } from "./tools.ts";
import { GROUPS, type Group } from "./verbs.ts";
import { configuredRepos, directoryExists, hasStore, STORE, syncStores, workspace, type Workspace } from "./workspace.ts";

type Action = (args: string, ctx: ExtensionCommandContext, client: LocalVerbProbe, ws: Workspace) => Promise<void>;

/** Drop control and bidirectional-override characters before showing lu or store text. */
export function visible(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "");
}

function display(text: string): string {
  const output = truncateHead(visible(text), { maxLines: 60, maxBytes: 8_192 });
  return output.content + (output.truncated ? "\n[more available through the lu_* tools]" : "");
}

async function output(client: LocalVerbProbe, ws: Workspace, group: Group, args: string[], signal?: AbortSignal) {
  if (!hasStore(ws.root, group)) throw new Error(`Missing ${STORE[group]} in ${ws.root}. Use /luuna-init.`);
  const r = await client.run([group, ...args], { cwd: ws.root, signal, timeoutMs: 15_000 });
  if (failed(r)) throw new Error(r.stderr.trim() || r.stdout.trim() || `lu ${group} ${args[0]} failed (${r.code}).`);
  return r.stdout.trim();
}

interface ReadyTicket { id: string; title: string; priority?: number }

async function ready(client: LocalVerbProbe, ws: Workspace, signal?: AbortSignal, limit = 50): Promise<ReadyTicket[]> {
  const payload = JSON.parse(await output(client, ws, "tickets", ["ready", "--respect-schedule", "--limit", String(limit), "--json"], signal));
  if (!Array.isArray(payload.issues) || !payload.issues.every((t: ReadyTicket) =>
    typeof t?.id === "string" && typeof t.title === "string")) throw new Error("Unexpected tickets ready response.");
  return payload.issues;
}

export function registerCommands(pi: ExtensionAPI, env: ToolEnv, prime: (ctx: ExtensionCommandContext) => Promise<string>) {
  /** A command that needs a trusted project and a working lu. Errors become a warning, never a throw. */
  function register(name: string, description: string, action: Action) {
    pi.registerCommand(name, { description, handler: async (args, ctx) => {
      try {
        if (!ctx.hasUI) return;
        if (!ctx.isProjectTrusted()) throw new Error("Trust this project in Pi to enable its Luuna stores.");
        const { lu, problem } = env.client();
        if (!lu) throw new Error(problem ?? "lu not available");
        await action(args.trim(), ctx, lu, await env.workspace(ctx.cwd));
      } catch (error) {
        ctx.ui.notify(display(error instanceof Error ? error.message : String(error)), "warning");
      }
    } });
  }

  register("luuna-sync", "Commit the four Luuna store paths in this checkout", async (_args, ctx, _lu, ws) => {
    if (ws.linked || !ws.commonDir) throw new Error("Run /luuna-sync in the main Git checkout.");
    if (!await ctx.ui.confirm("Commit Luuna stores?", `${ws.root}\nCommit changes in the Missions, Atlas, Beacon and Intent directories.`)) return;
    const result = await env.lock.run(ws.commonDir, () => syncStores(ws));
    ctx.ui.notify(display(result), "info");
  });

  register("luuna-prime", "Refresh the current repository context and footer", async (_args, ctx) => {
    const context = await prime(ctx);
    await env.afterWrite(ctx);
    ctx.ui.notify(context ? `Luuna context refreshed (${context.length} characters).` : "No Luuna context. Use /luuna for store status.", "info");
  });

  register("luuna-prompt", "Insert a resolved Beacon prompt into the editor", async (name, ctx, lu, ws) => {
    if (!name) {
      const list = JSON.parse(await output(lu, ws, "prompts", ["query", "--status", "active", "--json"], ctx.signal));
      if (!Array.isArray(list.prompts)) throw new Error("Unexpected prompts query response.");
      const names = list.prompts.map((p: { name: string }) => p.name).filter((n: unknown) => typeof n === "string" && visible(n) === n);
      if (!names.length) return ctx.ui.notify("No active Beacon prompts in this checkout.", "info");
      name = await ctx.ui.select("Insert a Beacon prompt", names) ?? "";
    }
    if (!name) return;
    if (name.startsWith("-")) throw new Error("Provide a Beacon prompt name or name@version.");
    const rendered = await output(lu, ws, "prompts", ["resolve", name], ctx.signal);
    const body = rendered.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
    if (!body.trim()) throw new Error("The resolved Beacon prompt is empty.");
    ctx.ui.pasteToEditor(body);
  });

  register("luuna-memory", "Search this repository's Atlas memory", async (query, ctx, lu, ws) => {
    query ||= (await ctx.ui.input("Search Atlas", "Search term"))?.trim() ?? "";
    if (query) ctx.ui.notify(display(await output(lu, ws, "memory", ["search", query], ctx.signal)), "info");
  });

  register("luuna-repos", "Show ready work in the current checkout and LUUNA_PI_REPOS", async (_args, ctx, lu, current) => {
    const seen = new Set<string>();
    const rows: string[] = [];
    for (const path of configuredRepos(process.env.LUUNA_PI_REPOS ?? "", current.root)) {
      if (ctx.signal?.aborted) return;
      try {
        if (!directoryExists(path)) throw new Error("directory unavailable");
        const ws = await workspace(path);
        if (seen.has(ws.root)) continue;
        seen.add(ws.root);
        const stores = GROUPS.filter(g => hasStore(ws.root, g));
        const info = [ws.root, stores.length ? stores.join(", ") : "No Luuna stores"];
        if (stores.includes("tickets")) {
          const list = await ready(lu, ws, ctx.signal, 3);
          info.push(list.length ? list.map(t => `  ${t.id}  ${t.title}`).join("\n") : "  No ready tickets");
        }
        rows.push(info.join("\n"));
      } catch (error) {
        rows.push(`${path}\n  ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (!process.env.LUUNA_PI_REPOS) rows.push(`Set LUUNA_PI_REPOS to additional checkout paths separated by "${delimiter}".`);
    ctx.ui.notify(display(rows.join("\n\n")), "info");
  });

  // Read-only and runs no lu, like the lu_config tool: works without lu and before the project is trusted.
  pi.registerCommand("luuna-config", {
    description: "Audit this repository's Luuna configuration (AGENTS.md, CLAUDE.md, stores, merge rules)",
    handler: async (_args, ctx) => {
      const report = auditConfig((await env.workspace(ctx.cwd)).root);
      ctx.ui.notify(formatReport(report), report.findings.some((f) => f.severity === "warn") ? "warning" : "info");
    },
  });
}
