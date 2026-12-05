/**
 * Session context: what `lu prime` and `lu intent prime --hook` print, joined into one section
 * of the system prompt. `lu prime` covers tickets, memory and prompts; Intent has its own prime.
 */
import { runLu } from "./lu.ts";

export const MAX_CONTEXT_CHARS = 16_000;

export async function gatherPrime(bin: string, root: string, signal?: AbortSignal): Promise<string> {
  const [main, intent] = await Promise.all([
    runLu(bin, ["prime"], { cwd: root, signal, timeoutMs: 30_000 }),
    runLu(bin, ["intent", "prime", "--hook"], { cwd: root, signal, timeoutMs: 30_000 }),
  ]);
  const parts = [main, intent].filter((r) => r.code === 0 && r.stdout.trim()).map((r) => r.stdout.trim());
  let text = parts.join("\n\n");
  if (text.length > MAX_CONTEXT_CHARS) text = text.slice(0, MAX_CONTEXT_CHARS) + "\n\n[lu context cut; run lu_tickets prime or lu_memory prime for more]";
  // In Pi the agent reaches lu through the lu_* tools, so say so once above lu's own text.
  return text
    ? "This repository uses Luuna. Use the lu_tickets, lu_memory, lu_prompts and lu_intent tools for the commands below " +
        "(lu_tickets ready = `lu tickets ready`). Never edit files under .luuna/ directly.\n\n" + text
    : "";
}

/** Count of ready tickets for the footer, or undefined when there is no ticket store. */
export async function readyCount(bin: string, root: string): Promise<number | undefined> {
  const r = await runLu(bin, ["tickets", "ready", "--json"], { cwd: root, timeoutMs: 15_000 });
  try {
    const j = JSON.parse(r.stdout) as { success?: boolean; count?: number };
    return j.success ? j.count : undefined;
  } catch {
    return undefined;
  }
}
