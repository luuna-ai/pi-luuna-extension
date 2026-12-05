import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import { truncateHead } from "@earendil-works/pi-coding-agent";
import { delimiter } from "node:path";
import { GROUPS, type Group } from "./verbs.ts";
import { failed, type ToolEnv } from "./tools.ts";
import type { LocalVerbProbe } from "./lu.ts";
import { configuredRepos, directoryExists, hasStore, STORE, syncStores, workspace, type Workspace } from "./workspace.ts";

type Action = (args: string, ctx: ExtensionCommandContext, client: LocalVerbProbe, ws: Workspace) => Promise<void>;

function visible(text: string): string {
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

export function registerCommands(pi: ExtensionAPI, env: ToolEnv, binary: () => string | undefined,
  prime: (ctx: ExtensionCommandContext) => Promise<string>) {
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

  register("luuna", "Show this checkout, its Luuna stores, ready work and intent queue", async (_args, ctx, lu, ws) => {
    const stores = GROUPS.filter(g => hasStore(ws.root, g));
    const lines = [ws.root, `lu: ${binary()}`, `identity: ${env.agentName()}`,
      `stores: ${stores.join(", ") || "none — run /luuna-init"}`];
    if (ws.linked) lines.push("Linked worktree. Luuna can share Missions and Atlas with the main checkout.");
    for (const [group, verb] of [["tickets", "ready"], ["intent", "queue"]] as const) {
      if (!stores.includes(group)) continue;
      try {
        const args = group === "tickets" ? [verb, "--respect-schedule"] : [verb];
        lines.push(await output(lu, ws, group, args, ctx.signal));
      } catch (error) {
        lines.push(`${group}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    ctx.ui.notify(display(lines.join("\n")), "info");
  });

  register("luuna-init", "Initialize missing Luuna stores in this checkout", async (_args, ctx, lu, ws) => {
    const missing = GROUPS.filter(g => !hasStore(ws.root, g));
    if (!missing.length) return ctx.ui.notify("All four Luuna stores are initialized.", "info");
    if (!await ctx.ui.confirm("Initialize Luuna stores?", `${ws.root}\n${missing.map(g => STORE[g]).join(", ")}`)) return;
    const results: string[] = [];
    let errors = false;
    await env.lock.run(ws.commonDir ?? ws.root, async () => {
      for (const group of missing) {
        if (hasStore(ws.root, group)) continue;
        const r = await lu.run([group, "init"], { cwd: ws.root, signal: ctx.signal });
        errors ||= failed(r);
        results.push(`${group}: ${failed(r) ? (r.stderr || r.stdout).trim() || "failed" : "initialized"}`);
      }
    });
    await env.afterWrite(ctx);
    ctx.ui.notify(display(results.join("\n") || "Stores already initialized."), errors ? "warning" : "info");
  });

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

  register("luuna-ticket", "Choose and claim a ready ticket, then prepare an editable work prompt", async (_args, ctx, lu, ws) => {
    const tickets = await ready(lu, ws, ctx.signal);
    if (!tickets.length) return ctx.ui.notify("No ready tickets in this checkout.", "info");
    const labels = tickets.map(t => visible(`${t.id}  ${t.title}`));
    const selected = await ctx.ui.select("Claim a ready ticket", labels);
    const ticket = selected === undefined ? undefined : tickets[labels.indexOf(selected)];
    if (!ticket) return;
    await env.lock.run(ws.commonDir ?? ws.root,
      () => output(lu, ws, "tickets", ["claim", ticket.id, "--as", env.agentName(), "--json"], ctx.signal));
    ctx.ui.pasteToEditor(`Work on Luuna ticket ${ticket.id}. Read it with lu_tickets show-issue, check relevant project memory, implement and verify the change, then close the ticket with the result.`);
    await env.afterWrite(ctx);
    ctx.ui.notify(`Claimed ${ticket.id}. Review the prompt in the editor.`, "info");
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
}
