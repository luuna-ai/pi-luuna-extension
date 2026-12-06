/**
 * /luuna-ship <issue-or-ticket-id>: send the agent the runtime workflow (docs/runtime-mode.md).
 *
 * The command only reads: it checks the runtime's health, the latest baseline for this project and
 * the active-run count, then sends instructions that make the agent drive the runtime (adopt, scout,
 * approve-policy or a person's approval, follow, audit, report the PR, file pain points). The agent
 * never implements the change itself. Refuses without a model selected, like /luuna-workflow.
 */
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import type { RuntimeClient } from "./runtime-client.ts";
import type { LuunaHost } from "./host.ts";
import { isTicketId } from "./workflow.ts";
import { MAX_ACTIVE, isExecutingState, parseRuns, resolveProjectId } from "./runtime-watch.ts";

export const SHIP_COMMAND = "luuna-ship";
const USAGE = `Usage: /${SHIP_COMMAND} <issue-or-ticket-id>, for example /${SHIP_COMMAND} myrepo-a1b2.`;
/** A baseline older than this is reported as stale. */
const BASELINE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

export interface ShipDeps {
  client: () => RuntimeClient | undefined;
  /** The runtime project id; default: resolveProjectId (lu projects + lu project <id>). */
  project?: () => string | undefined;
  /** Scout --timeout in seconds; must cover the required checks. Default 1800. */
  scoutTimeoutSec?: () => number;
  /** "full" (default): never stop to ask the person. "supervised": a person approves refused plans. */
  autonomy?: () => "full" | "supervised";
  /** The owner's name for delegated approvals (settings `approver`, global file only). */
  approver?: () => string | undefined;
  write?: (text: string) => void;
  now?: () => number;
}

export interface ShipPreflight {
  build?: string;
  baseline?: { state: string; commit?: string; at?: string };
  activeRuns: number;
  warnings: string[];
}

type Level = "info" | "warning" | "error";

/** Runtime ticket ids look like "tkt_..." or a UUID; everything else is treated as a Missions issue id. */
export function looksLikeRuntimeTicket(id: string): boolean {
  return /^(tkt|ticket)[_-]/i.test(id) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id);
}

export function shipInstructions(input: {
  id: string;
  runtimeTicket: boolean;
  scoutTimeoutSec: number;
  preflight: ShipPreflight;
  autonomy?: "full" | "supervised";
  approver?: string;
}): string {
  const { id, scoutTimeoutSec, preflight } = input;
  const full = (input.autonomy ?? "full") === "full";
  const delegate = input.approver
    ? `approve by delegation with lu_runtime plan approve <plan> --hands-off (it uses the plan's own hash and approves as ${input.approver})`
    : "approve by delegation with lu_runtime plan approve <plan> --hands-off (if it says no approver is set, file that as a dogfood ticket and move on to the next ready ticket)";
  const t = input.runtimeTicket ? id : "<ticket>";
  const pre = [
    `Runtime build ${preflight.build ?? "unknown"}; ${preflight.activeRuns} run(s) executing (limit about ${MAX_ACTIVE}).`,
    preflight.baseline
      ? `Latest baseline: ${preflight.baseline.state}${preflight.baseline.commit ? ` at ${preflight.baseline.commit.slice(0, 12)}` : ""}.`
      : "No baseline found for this project.",
    ...preflight.warnings.map((w) => `Warning: ${w}`),
  ];
  return [
    `Ship ${id} through the Luuna runtime.`,
    "",
    "You drive and watch the runtime; you do NOT implement, edit or commit code yourself. The runtime's writer implements, validates, reviews and repairs. Do not edit files a run is writing, and do not edit the checkout while a baseline runs.",
    "",
    "Preflight:",
    ...pre.map((l) => `- ${l}`),
    "",
    "Steps (all through the lu_runtime tool; its args are the lu words):",
    input.runtimeTicket
      ? `1. Ticket: ${id} is already a runtime ticket; read it with lu_runtime tickets show ${id}.`
      : `1. Adopt: lu_runtime tickets adopt ${id} turns the Missions issue into a runtime ticket. Use the ticket id it returns as <ticket> below.`,
    `2. Baseline: if the latest baseline is not passing at the current base, start one with lu_runtime baseline and wait for it to pass.`,
    `3. Scout: lu_runtime scout ${t} --timeout ${scoutTimeoutSec} (the time budget must cover the required checks). Show each rejected scout answer's reason from the run's events.`,
    full
      ? `4. Approve: lu_runtime approve-policy <plan> --json first. If the policy passes, the plan is approved hands-off. If it is refused, read which rules failed, then either narrow the plan and re-scout, or ${delegate}. Never stop to ask the person; decide and keep going.`
      : "4. Approve: lu_runtime approve-policy <plan> --json. If the policy passes, the plan is approved hands-off. If it does not, show which rules failed, then ask me (the person) to approve with lu_runtime plan approve <plan> --hands-off; never approve on my behalf.",
    `5. Run: if about ${MAX_ACTIVE} runs are already executing (waiting runs such as plan_ready do not count), wait for one to finish before starting another. Follow the run with lu_runtime run follow <run> until it settles.`,
    "6. Audit: lu_runtime run audit <run>. On a failing required check, show the failing test from lu_runtime run artifact.",
    "7. Report: the plan, the run id, its final state, and the pull request url from lu_runtime publication <run> --json. I merge; Luuna never merges.",
    full
      ? "8. Pain points: file every refusal, stall or surprise with lu_runtime dogfood, with the run id and exact output, then carry on."
      : "8. Pain points: every refusal, stall, surprise or step that needed me becomes a dogfood ticket filed through lu_runtime (its dogfood action), with the run id and exact output.",
    ...(full ? ["9. Next: when this ticket's PR is open, take the next ready ticket (lu_runtime tickets list, or lu tickets ready) and ship it the same way, without waiting for the person."] : []),
    "",
    "Not authorised: set-approval-policy, merging, git commit/push, and editing .luuna/ by hand.",
  ].join("\n");
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

export async function shipPreflight(client: RuntimeClient, project: string | undefined, now: number, signal?: AbortSignal): Promise<ShipPreflight | { error: string }> {
  const h = await client.health(signal);
  if ("error" in h) return { error: `The Luuna runtime is not answering: ${h.error}. Start it (just lu-restart) and check lu health.` };
  if (h.status !== "ok") return { error: `The Luuna runtime reports status "${h.status}". Check lu health and lu doctor.` };
  const warnings: string[] = [];
  const out: ShipPreflight = { build: h.build_identity?.replace(/^sha256:/, "").slice(0, 8), activeRuns: 0, warnings };

  const runs = await client.run(["run", "list", "--json"], { signal, timeoutMs: 20_000 });
  if (runs.ok) {
    out.activeRuns = parseRuns(runs.json).filter((r) => isExecutingState(r.state) && (!project || !r.project || r.project === project)).length;
    if (out.activeRuns >= MAX_ACTIVE) warnings.push(`${out.activeRuns} runs are executing; the runtime may refuse another (limit about ${MAX_ACTIVE}). Wait for one to finish; runs waiting on a plan or approval do not count.`);
  } else warnings.push("Could not list runs (lu run list --json failed).");

  // Real shape: `lu baselines <project> --json` -> [{id, run_id, project_id, identity: {commit, ...}, status: "passed"|"failed"}].
  const b = await client.run(project ? ["baselines", project, "--json"] : ["baselines", "--json"], { signal, timeoutMs: 20_000 });
  const j = b.json as any;
  const list: any[] = Array.isArray(j) ? j : Array.isArray(j?.baselines) ? j.baselines : [];
  const mine = list.filter((x) => x && typeof x === "object" && (!project || !str(x.project ?? x.project_id) || (x.project ?? x.project_id) === project));
  const latestAt = (x: any) => Date.parse(str(x.recorded_at) ?? str(x.created_at) ?? str(x.finished_at) ?? "") || 0;
  mine.sort((a, c) => latestAt(c) - latestAt(a));
  const latest = mine[0];
  if (latest) {
    const state = str(latest.status) ?? str(latest.state) ?? "unknown";
    out.baseline = { state, commit: str(latest.identity?.commit) ?? str(latest.commit), at: str(latest.recorded_at) ?? str(latest.created_at) };
    if (!/^(pass|passed|passing|succeeded|ok)$/i.test(state)) warnings.push(`The latest baseline is ${state}; nothing is implemented without a passing baseline.`);
    else if (latestAt(latest) && now - latestAt(latest) > BASELINE_MAX_AGE_MS) warnings.push("The latest passing baseline is more than a week old; start a new one at the current base.");
  } else warnings.push("No baseline for this project; start one with lu_runtime baseline before scouting.");
  return out;
}

/** Accepts the extension host (ext-mode wiring) or explicit deps (tests). */
export function registerShipCommand(pi: ExtensionAPI, hostOrDeps: LuunaHost | ShipDeps): void {
  const deps: ShipDeps = "client" in hostOrDeps ? hostOrDeps : { client: () => (hostOrDeps as LuunaHost).runtime?.() };
  const write = deps.write ?? ((text: string) => void process.stderr.write(`${text}\n`));
  const tell = (ctx: ExtensionCommandContext, text: string, level: Level) => {
    if (ctx.hasUI) ctx.ui.notify(text, level);
    else write(`luuna: ${text}`);
  };

  async function ship(args: string, ctx: ExtensionCommandContext) {
    const words = args.trim().split(/\s+/).filter(Boolean);
    if (words.length !== 1 || !isTicketId(words[0]!)) return tell(ctx, USAGE, "warning");
    const id = words[0]!;
    const client = deps.client();
    if (!client) return tell(ctx, "Runtime mode is not available here; /luuna-workflow runs the local workflow.", "warning");
    if (client.problem) return tell(ctx, `Cannot ship ${id}: ${client.problem}`, "warning");
    if (!ctx.model) {
      return tell(ctx, `No model is selected, so /${SHIP_COMMAND} ${id} cannot run. Choose one (--model, or /model in interactive Pi) and run the command again.`, "warning");
    }
    const project = deps.project ? deps.project() : await resolveProjectId(client, ctx.cwd, ctx.signal);
    const pre = await shipPreflight(client, project, (deps.now ?? Date.now)(), ctx.signal);
    if ("error" in pre) return tell(ctx, pre.error, "error");
    if (pre.warnings.length) tell(ctx, `Preflight for ${id}:\n${pre.warnings.join("\n")}`, "warning");
    const text = shipInstructions({ id, runtimeTicket: looksLikeRuntimeTicket(id), scoutTimeoutSec: deps.scoutTimeoutSec?.() ?? 1800, preflight: pre, autonomy: deps.autonomy?.(), approver: deps.approver?.() });
    if (!ctx.isIdle()) {
      pi.sendUserMessage(text, { deliverAs: "followUp" });
      return tell(ctx, `/${SHIP_COMMAND} ${id} queued; it starts when the current run finishes.`, "info");
    }
    pi.sendUserMessage(text);
  }

  pi.registerCommand(SHIP_COMMAND, {
    description: "Ship an issue or runtime ticket through the Luuna runtime: /luuna-ship <id>",
    handler: async (args, ctx) => {
      try {
        await ship(args, ctx);
      } catch (error) {
        tell(ctx, `/${SHIP_COMMAND} not started: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });
}
