/**
 * Whether a run already opened its pull request. A hands-off run stays `reviewed` after it opens its PR
 * (live: workflow c80c055a, luuna-ai/pi-luuna-extension#5), so the watcher, the widget and /luuna-today
 * ask `lu publication <run> --json` for runs in `reviewed`: {publication_state: "pr_open" | "published"
 * | "merged", repositories: {<repo>: {pull_request: {url}}}}. A found PR is cached for good; a miss is
 * asked again after MISS_TTL_MS.
 */
import type { RuntimeClient } from "./runtime-client.ts";

export interface Publication {
  state?: string;
  prUrl?: string;
}

const OPEN = /^(pr_open|pr_opened|published|merged)$/i;
const MISS_TTL_MS = 60_000;
const hits = new Map<string, Publication>();
const misses = new Map<string, number>();

/** The PR url and state from a `lu publication --json` answer; undefined when no PR is open. */
export function publicationOf(json: unknown): Publication | undefined {
  const j = (json && typeof json === "object" ? json : {}) as Record<string, any>;
  const state = typeof j.publication_state === "string" ? j.publication_state : typeof j.state === "string" ? j.state : undefined;
  const url = JSON.stringify(j).match(/https?:\/\/[^"\s]+\/pull\/\d+/)?.[0];
  if (!url && !(state && OPEN.test(state))) return undefined;
  return { state, prUrl: url };
}

/** Whether a run in this state may have opened its PR without leaving the active states. */
export const mayHavePr = (state: string) => /^reviewed$/i.test(state);

/** The run's open publication (cached), or undefined. */
export async function openPublication(client: Pick<RuntimeClient, "run">, runId: string, now = Date.now(), signal?: AbortSignal): Promise<Publication | undefined> {
  const hit = hits.get(runId);
  if (hit) return hit;
  const missed = misses.get(runId);
  if (missed !== undefined && now - missed < MISS_TTL_MS) return undefined;
  const r = await client.run(["publication", runId, "--json"], { signal, timeoutMs: 15_000 }).catch(() => undefined);
  const p = r?.ok ? publicationOf(r.json) : undefined;
  if (p) {
    hits.set(runId, p);
    misses.delete(runId);
  } else misses.set(runId, now);
  return p;
}

/** Tests: forget the cache. */
export function clearPublicationCache(): void {
  hits.clear();
  misses.clear();
}
