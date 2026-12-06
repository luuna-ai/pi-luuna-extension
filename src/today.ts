/**
 * /luuna-today: what Luuna did today and what waits on the owner, as one framed card (render.ts).
 *
 * Pure: autonomy.ts gathers the data (run list, ledgers, policy, ticket titles); this file decides what
 * waits on the owner and draws it. Waiting on you means: plans ready but unapproved (with why), runs
 * that need a person, the latest failed run per ticket (or per kind and project for baselines) that a
 * later success has not superseded, and stopped hands-off runs. Every item has a next step.
 */
import { ICON, type Card, type Th, clip, columns, money, plainTheme, relTime, section, shortId, stateLook } from "./render.ts";
import { isActiveState } from "./run-states.ts";

export interface TodayRun {
  id: string;
  kind?: string;
  state: string;
  ticket?: string;
  plan?: string;
  project?: string;
  createdAt?: string;
  prUrl?: string;
  stopReason?: string;
  cost?: number;
}

export interface TodaySentinel {
  ticket?: string;
  project?: string;
  owner: string;
  title: string;
  labels?: string[];
  action: string;
}

export interface TodayData {
  at: string;
  level: string;
  runtimeOwned: boolean;
  paused?: string;
  streak: number;
  maxStreak: number;
  spend: number;
  cap: number | null;
  /** Today's runs (newest first). */
  runs: TodayRun[];
  /** Every run of the project, for "waiting on you" (superseded failures need the later runs). */
  all: TodayRun[];
  approvals: { kind: string; subject: string; detail?: string }[];
  /** plan id -> failing policy rules, from the approval ledger. */
  refusedPlans: Record<string, string>;
  /** Whether the project has an approval policy (undefined: unknown), and the configured approver. */
  hasPolicy?: boolean;
  approver?: string;
  titles: Record<string, string>;
  sentinel: TodaySentinel[];
  coach?: string;
  queued: string[];
  changes: string[];
}

export interface WaitingItem {
  icon: string;
  tone: "warning" | "error" | "muted";
  id: string;
  what: string;
  why?: string;
  next: string;
}

const FAILED = /^(failed|failure|error|errored|stopped|aborted|rejected|expired|timed_out|blocked|testing_blocked)$/i;
const SUCCESS = /^(succeeded|success|completed|complete|done|published|merged|passed)$/i;
const NEEDS_HUMAN = /needs_human|needs-human|awaiting|policy_refused|paused/i;
const HANDS_OFF = /hands.?off/i;

const ts = (r: TodayRun) => Date.parse(r.createdAt ?? "") || 0;

/** "no approval policy · set one (owner) or approver in luuna.json", or how this plan gets approved. */
export function approvalHint(plan: string | undefined, d: Pick<TodayData, "hasPolicy" | "approver" | "refusedPlans">): { why: string; next: string } {
  const p = plan ? shortId(plan) : "<plan>";
  const failing = plan ? d.refusedPlans[plan] : undefined;
  if (d.hasPolicy === false) {
    return d.approver
      ? { why: `no approval policy; approver ${d.approver} set`, next: `lu plan approve ${p} --hands-off (delegated to ${d.approver})` }
      : { why: "no approval policy and no approver set", next: "set one (owner) or approver in luuna.json" };
  }
  if (failing) return { why: `policy refused: ${failing}`, next: d.approver ? `re-scout narrower, or lu plan approve ${p} --hands-off` : "re-scout narrower, or approve it yourself" };
  return { why: "plan ready, not approved yet", next: `lu approve-policy ${p}` };
}

/** What waits on the owner, most urgent first. */
export function waitingOn(d: TodayData): WaitingItem[] {
  const title = (r: TodayRun) => (r.ticket ? d.titles[r.ticket] ?? `ticket ${shortId(r.ticket)}` : `${r.kind ?? "run"}${r.project ? ` · ${r.project}` : ""}`);
  const out: WaitingItem[] = [];
  const active = d.all.filter((r) => isActiveState(r.state));
  for (const r of active.filter((r) => /^plan_ready$/i.test(r.state))) {
    const h = approvalHint(r.plan, d);
    out.push({ icon: ICON.waiting, tone: "warning", id: shortId(r.id), what: `${clip(title(r), 48)} · plan ready`, why: h.why, next: h.next });
  }
  for (const r of active.filter((r) => !/^plan_ready$/i.test(r.state) && NEEDS_HUMAN.test(r.state))) {
    out.push({ icon: ICON.warn, tone: "warning", id: shortId(r.id), what: `${clip(title(r), 48)} · ${r.state.replace(/_/g, " ")}`, next: `lu run show ${shortId(r.id)}` });
  }
  // The latest settled run per ticket (or per kind and project): only a failure that nothing later fixed.
  const groups = new Map<string, TodayRun[]>();
  for (const r of d.all.filter((r) => !isActiveState(r.state))) {
    const key = r.ticket ?? `${r.kind ?? "run"}:${r.project ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  for (const runs of groups.values()) {
    const latest = runs.sort((a, b) => ts(b) - ts(a))[0]!;
    if (SUCCESS.test(latest.state) || !FAILED.test(latest.state)) continue;
    const handsOff = HANDS_OFF.test(`${latest.state} ${latest.stopReason ?? ""}`);
    out.push({
      icon: handsOff ? ICON.cancelled : ICON.failed,
      tone: "error",
      id: shortId(latest.id),
      what: `${clip(title(latest), 48)} · ${handsOff ? "hands-off stopped" : latest.state.replace(/_/g, " ")}`,
      why: latest.stopReason ? clip(latest.stopReason.split(/;\s|\.\s/)[0]!, 90) : undefined,
      next: handsOff ? `lu run audit ${shortId(latest.id)}, then repair or re-plan` : `lu run audit ${shortId(latest.id)}`,
    });
  }
  return out;
}

/** The /luuna-today card. */
export function todayCard(d: TodayData, th: Th = plainTheme, now = Date.parse(d.at)): Card {
  const body: string[] = [];
  const titleOf = (r: TodayRun) => (r.ticket ? d.titles[r.ticket] ?? `ticket ${shortId(r.ticket)}` : r.project ?? "");

  body.push(section(`Runs (${d.runs.length})`));
  if (d.runs.length) {
    body.push(...columns(d.runs.slice(0, 12).map((r) => {
      const l = stateLook(r.state);
      return [th.fg(l.color, l.icon), th.fg("text", shortId(r.id)), th.fg("muted", r.kind ?? "run"), th.fg("text", clip(titleOf(r), 34)), th.fg(l.color, l.label), th.fg("dim", relTime(r.createdAt, now)), th.fg("dim", money(r.cost))];
    })));
    if (d.runs.length > 12) body.push(th.fg("dim", `+${d.runs.length - 12} more · /luuna-runs`));
  } else body.push(th.fg("dim", "none"));

  const prs = d.runs.filter((r) => r.prUrl || /^published$/i.test(r.state));
  body.push(section(`Pull requests (${prs.length})`));
  body.push(...(prs.length ? prs.map((r) => `${th.fg("success", ICON.pr)} ${th.fg("accent", r.prUrl ?? "published")} ${th.fg("dim", `${shortId(r.id)} · ${clip(titleOf(r), 40)}`)}`) : [th.fg("dim", "none")]));

  const policy = d.approvals.filter((r) => r.kind === "policy").length;
  const delegated = d.approvals.filter((r) => r.kind === "delegated").length;
  body.push(section(`Approvals (${policy} policy · ${delegated} delegated)`));
  body.push(...(d.approvals.length
    ? d.approvals.slice(-8).map((r) => r.kind === "policy"
      ? `${th.fg("success", ICON.success)} ${th.fg("text", `plan ${shortId(r.subject)}`)} ${th.fg("dim", "by policy")}`
      : `${th.fg("warning", ICON.warn)} ${th.fg("text", `plan ${shortId(r.subject)}`)} ${th.fg("warning", clip(r.detail ?? r.kind, 60))}`)
    : [th.fg("dim", "none")]));

  const waiting = waitingOn(d);
  body.push(section(`Waiting on you (${waiting.length})`));
  if (waiting.length) {
    for (const w of waiting.slice(0, 10)) {
      body.push(`${th.fg(w.tone, w.icon)} ${th.fg("text", w.id)}  ${th.fg("text", w.what)}`);
      if (w.why) body.push(`   ${th.fg("dim", w.why)}`);
      body.push(`   ${th.fg("muted", "next:")} ${th.fg("accent", w.next)}`);
    }
  } else body.push(th.fg("success", `${ICON.success} nothing`));

  body.push(section(`Sentinel (${d.sentinel.length})`));
  body.push(...(d.sentinel.length
    ? columns(d.sentinel.slice(0, 8).map((s) => [
      s.action === "filed" ? th.fg("warning", ICON.bug) : s.action === "deferred" ? th.fg("warning", ICON.warn) : th.fg("dim", ICON.dot),
      s.action === "deferred" ? th.fg("warning", "deferred (cap)") : th.fg("accent", s.ticket ? shortId(s.ticket) : "-"),
      th.fg("muted", s.project ?? s.owner),
      th.fg("dim", (s.labels ?? []).join(",")),
      th.fg("text", clip(s.title, 40)),
    ]))
    : [th.fg("dim", "none")]));

  body.push(section("Coach"), d.coach ? th.fg("text", d.coach) : th.fg("dim", "none yet"));

  body.push(section("Spend"), `${th.fg("text", money(d.spend) || "$0.00")} ${th.fg("muted", "today in this project")}${th.fg("dim", d.cap !== null ? ` · ${money(d.cap)} daily cap` : " · no daily cap")}`);

  body.push(section("Autonomy"));
  body.push(`${th.fg("text", `level ${d.level}`)}${th.fg("dim", d.runtimeOwned ? " (runtime-owned)" : " (local)")}${d.paused ? ` ${th.fg("error", `${ICON.cancelled} paused: ${d.paused}`)}` : ""}${th.fg("dim", ` · failure streak ${d.streak}/${d.maxStreak}`)}`);
  for (const c of d.changes.slice(-5)) body.push(th.fg("dim", c));
  if (d.queued.length) body.push(section(`Held during quiet hours (${d.queued.length})`), ...d.queued.slice(-6).map((q) => th.fg("dim", clip(q.split("\n")[0]!, 100))));

  const urgent = waiting.length;
  const head = `${th.fg("accent", ICON.brand)} ${th.fg("accent", th.bold("luuna today"))} ${th.fg("dim", `· ${new Date(d.at).toDateString()} ·`)}${urgent ? ` ${th.fg("warning", `${ICON.waiting} ${urgent} waiting on you`)}` : ` ${th.fg("success", `${ICON.success} nothing waiting`)}`}`;
  return { head, body, foot: "/luuna-runs · /luuna-pause · /luuna-resume" };
}
