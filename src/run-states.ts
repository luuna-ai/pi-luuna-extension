/**
 * Run-state classes shared by the watcher, preflight, /luuna-ship and the dashboard.
 *
 * The runtime's 4-run limit (luuna-runtime baselines.rs, `state.active`) counts only runs with a live
 * executing task, and the runtime does not expose that count. These sets approximate it from
 * `lu run list --json` states (luuna-domain RunState):
 *  - executing: a worker is (or is about to be) running: queued, running, exploring, implementing,
 *    validating, reviewing, plus repairing/publishing/scouting spellings;
 *  - waiting: not terminal, but no worker runs and the next step belongs to someone (plan_ready,
 *    approved, reviewed, testing_blocked, discovered, paused, ...). Waiting runs never block.
 *  - terminal: completed, failed, cancelled, interrupted, and similar.
 */
const TERMINAL = new Set([
  "succeeded", "success", "completed", "complete", "done", "published", "merged",
  "failed", "failure", "error", "errored", "rejected", "blocked", "stopped", "aborted",
  "cancelled", "canceled", "expired", "timed_out", "abandoned", "interrupted", "closed", "superseded",
]);

const EXECUTING = new Set([
  "queued", "running", "exploring", "scouting", "implementing", "validating", "reviewing",
  "repairing", "publishing", "testing", "baselining",
]);

/** Not terminal: the watcher keeps following it. */
export function isActiveState(state: string): boolean {
  return !TERMINAL.has(state.toLowerCase());
}

/** A live worker task: counts toward the runtime's (approximate) run limit. */
export function isExecutingState(state: string): boolean {
  return EXECUTING.has(state.toLowerCase());
}

/** Not terminal and not executing: waits on a person or a next step; never blocks a new run. */
export function isWaitingState(state: string): boolean {
  return isActiveState(state) && !isExecutingState(state);
}

/**
 * The short id lu accepts: the first 8 characters after any "<kind>-" prefix
 * ("exploration-1a2b3c4d..." -> "1a2b3c4d"). A bare UUID keeps its first 8 characters.
 */
export function shortId(id: string): string {
  // Every leading "<kind>-" prefix goes: "plan-ticket-153f4c95-..." -> "153f4c95", not "ticket-1".
  // Only when what follows looks like an id, so "fake-1" or "run-new" stay whole.
  const m = /^((?:[a-z_]*[g-z_][a-z_]*-)+)([0-9a-f]{8}.*)$/i.exec(id);
  return (m ? m[2]! : id).slice(0, 8);
}
