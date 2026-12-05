import { LocalVerbProbe } from "./lu.ts";
import { hasStore } from "./workspace.ts";

export const MAX_CONTEXT_CHARS = 16_000;
const GUIDE = "This repository uses Luuna. Use lu_tickets, lu_memory, lu_prompts and lu_intent for their respective stores. Never hand-edit Luuna records.";

function clip(text: string, length: number): string {
  const marker = "\n[abridged; use the corresponding lu_* prime tool for more]";
  return text.length <= length ? text : text.slice(0, length - marker.length) + marker;
}

export async function gatherPrime(client: LocalVerbProbe, root: string, signal?: AbortSignal): Promise<string> {
  const hasMain = (["tickets", "memory", "prompts"] as const).some(group => hasStore(root, group));
  const opts = { cwd: root, signal, timeoutMs: 15_000 };
  const [main, intent] = await Promise.all([
    hasMain ? client.run(["prime", "--budget", "1800"], opts) : undefined,
    hasStore(root, "intent") ? client.run(["intent", "prime", "--hook"], opts) : undefined,
  ]);
  const output = (r: typeof main) => r?.code === 0 ? r.stdout.trim() : "";
  const primary = output(main);
  const goals = output(intent);
  if (!primary && !goals) return "";
  const budget = MAX_CONTEXT_CHARS - GUIDE.length - 4;
  // Keep the owner's intent visible even when the ticket and memory index fills the section.
  const intentSize = Math.min(goals.length, Math.max(4_000, budget - primary.length));
  return [GUIDE, clip(primary, budget - intentSize), clip(goals, intentSize)].filter(Boolean).join("\n\n");
}

export async function readyCount(client: LocalVerbProbe, root: string): Promise<number | undefined> {
  if (!hasStore(root, "tickets")) return undefined;
  const r = await client.run(["tickets", "ready", "--respect-schedule", "--limit", "51", "--json"], { cwd: root, timeoutMs: 15_000 });
  try {
    const j = JSON.parse(r.stdout);
    return r.code === 0 && j.success && typeof j.count === "number" ? j.count : undefined;
  } catch {
    return undefined;
  }
}
