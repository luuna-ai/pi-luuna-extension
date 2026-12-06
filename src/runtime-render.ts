/**
 * Human rendering of lu_runtime calls and results (TUI only). The model-facing text stays in
 * runtime-tools.ts / runtime-summaries.ts; these functions read the result's `details` (args, json,
 * state, ...) and its text, and return lines in the shared visual language of render.ts.
 */
import { parseRuntimeArgs } from "./runtime-client.ts";
import {
  ICON, type Card, type PhaseState, type Th, badge, bullets, cardText, clip, columns, duration, failureLines, money, phaseBar, progressBar, relTime, section, shortId, shortenIds, stateLook, tree, waitingFor, wrap,
} from "./render.ts";

type J = Record<string, any>;
const o = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
const s = (v: unknown): string | undefined => (typeof v === "string" && v ? v : typeof v === "number" ? String(v) : undefined);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const h8 = (v: unknown) => (s(v) ?? "").replace(/^sha256:/, "").slice(0, 8) || "-";
const sid = (v: unknown) => (s(v) ? shortId(s(v)!) : "-");

const brand = (th: Th) => th.fg("accent", ICON.brand) + th.fg("muted", " luuna");

/** Arguments that are ids (UUID-like or long hex) are shown as their short id. */
function shortArg(a: string): string {
  return /^[a-z_]*-?[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(a) || /^[0-9a-f]{12,}$/i.test(a) ? shortId(a) : shortenIds(a);
}

/** "◆ luuna · follow run 7ab93004": one line, verb in accent, ids short, flags dropped. */
export function callLine(args: { args?: string[]; dogfood?: { title?: string } }, th: Th): string {
  if (args.dogfood) return `${brand(th)} ${th.fg("dim", ICON.dot)} ${th.fg("accent", "dogfood")} ${th.fg("text", clip(args.dogfood.title ?? "", 70))}`;
  const a = args.args ?? [];
  const { verb, rest } = parseRuntimeArgs(a);
  const words = verb.length === 2 && verb[0] === "run" ? [verb[1]!, "run"] : verb;
  const shown = rest.filter((x) => !x.startsWith("-") && x !== "--json").map(shortArg);
  return `${brand(th)} ${th.fg("dim", ICON.dot)} ${th.fg("accent", th.bold(words.join(" ") || "lu"))}${shown.length ? ` ${th.fg("text", shown.join(" "))}` : ""}`;
}

export interface ResultView {
  text: string;
  details: J;
  isError?: boolean;
  expanded: boolean;
  isPartial: boolean;
  now?: number;
  /** The expand key hint ("ctrl+o to expand"), from the render context. */
  hint?: string;
}

/** A failure (refusal, failed verb) from the tool's text: headline, why, fix. */
export function failureOf(text: string): { headline: string; why?: string; fix?: string } {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const nextIdx = lines.findIndex((l) => /^Next:/i.test(l));
  const fixLine = nextIdx >= 0 ? lines[nextIdx]!.replace(/^Next:\s*/i, "") : undefined;
  const cmd = fixLine?.match(/lu_runtime \{args:\[([^\]]*)\]\}/);
  const fix = cmd ? `lu ${cmd[1]!.replace(/"/g, "").split(",").map((x) => shortArg(x.trim())).join(" ")}` : fixLine?.replace(/`/g, "");
  let first = lines[0] ?? "failed";
  // "lu run x … failed (exit 2)." then the reason: lead with the reason.
  const exit = /^lu (.+?) failed \(exit (\d+)\)\.?$/.exec(first);
  const rest = lines.slice(1).filter((_, i) => i + 1 !== nextIdx && !/^more: lu /.test(lines[i + 1]!) && !/^Note: /.test(lines[i + 1]!));
  if (exit) {
    const reason = rest.shift();
    // Lead with the reason ("npm-test blocked: missing dependency x"); the verb only when there is none.
    first = reason ? reason.replace(/^check\s+/i, "") : `${parseRuntimeArgs(exit[1]!.split(" ")).verb.join(" ")} failed (exit ${exit[2]})`;
  }
  const sentences = first.split(/(?<=\.)\s+/);
  const headline = sentences[0]!.replace(/[.:]$/, "");
  const why = [...sentences.slice(1), ...rest].join(" ").trim();
  return { headline, ...(why ? { why } : {}), ...(fix ? { fix } : {}) };
}

const SHOWN_PHASES = (phases: Record<string, PhaseState>) => Object.entries(phases).filter(([p, st]) => p !== "repair" || st !== "pending");

/** The walking window: collapsed views show at most `max` rows, then "… N more (to expand)". */
function windowed(rows: string[], v: ResultView, th: Th, max = 5): string[] {
  if (v.expanded || rows.length <= max) return rows;
  return [...rows.slice(0, max), th.fg("dim", `… ${rows.length - max} more${v.hint ? ` (${v.hint})` : ""}`)];
}

/** One check out of the runtime's stop reason. */
export interface CheckLine {
  name: string;
  state: string;
  detail?: string;
}

/** Split on a separator only outside parentheses: "a (x; y); b" -> ["a (x; y)", "b"]. */
export function splitTop(text: string, sep = ";"): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** "State (detail with (nested) parts)" -> [state, detail, after]; undefined without a leading word. */
function stateAndDetail(s: string): [string, string | undefined, string] | undefined {
  const m = /^([A-Za-z_ ]+?)\s*(\(|$|[.:])/.exec(s);
  if (!m) return undefined;
  const state = m[1]!;
  if (m[2] !== "(") return [state, undefined, s.slice(m[0].length).trim()];
  let depth = 0;
  const start = m[0].length - 1;
  for (let i = start; i < s.length; i++) {
    if (s[i] === "(") depth++;
    if (s[i] === ")" && --depth === 0) return [state, s.slice(start + 1, i), s.slice(i + 1).replace(/^[.:]?\s*/, "")];
  }
  return [state, s.slice(start + 1), ""];
}

/**
 * The runtime's long stop reason, split (real shape, test/real-runtime-json-3.ts):
 * "npm-ci: Failed (exit code 1); npm-test: Blocked (missing dependency: … (Cannot find module); add a
 * … recipe …); the checks ran in a temporary worktree …; if the checks need them, run lu repos tidy …"
 * -> one row per check, and the remaining clauses. Semicolons inside parentheses stay with their check.
 */
export function splitReason(reason: string): { checks: CheckLine[]; rest: string } {
  const checks: CheckLine[] = [];
  const rest: string[] = [];
  for (const part of splitTop(reason.replace(/^stopped:\s*/i, ""))) {
    const m = /^(?:check\s+)?([\w./@-]+):\s*(.*)$/s.exec(part);
    const sd = m ? stateAndDetail(m[2]!) : undefined;
    if (m && sd && /^(fail|block|pass|error|timed|skip|cancel|succeed)/i.test(sd[0])) {
      checks.push({ name: m[1]!, state: sd[0].trim().toLowerCase().replace(/ /g, "_"), detail: sd[1] });
      if (sd[2]) rest.push(sd[2]);
    } else rest.push(part);
  }
  return { checks, rest: rest.join("; ").trim() };
}

/** A check's detail, short: the clause before any parenthesis or semicolon; "exit code 1" -> "exit 1". */
export function shortDetail(detail: string): string {
  const head = splitTop(detail)[0] ?? detail;
  return head
    .replace(/\s*\(.*$/s, "")
    .replace(/exit code/i, "exit")
    .replace(/`/g, "")
    .replace(/^missing dependency: package (\S+) is not installed$/i, "missing dependency $1")
    .trim();
}

/** What to do, from the runtime's words: an explicit remediation, else the first imperative clause. */
export function fixOf(remediation: string | undefined, details: string[], rest: string): string | undefined {
  const imperative = /^(?:if [^,]+,\s*)?(run|add|install|set|start|rerun|remove|create|commit|tidy)\b/i;
  const clauses = [...details.flatMap((d) => splitTop(d).slice(1)), ...splitTop(rest)];
  const pick = remediation ?? clauses.find((c) => imperative.test(c));
  if (!pick) return undefined;
  return pick.replace(/\s*\([^()]*(\([^()]*\)[^()]*)*\)/g, "").replace(/,?\s+since\b.*$/s, "").replace(/`/g, "").split(/(?<=\.)\s+/)[0]!.replace(/\.$/, "").trim();
}

function checkRow(c: { name: string; state: string; detail?: string; ms?: number }, th: Th): string[] {
  const l = stateLook(c.state);
  const short = c.detail ? clip(shortenIds(shortDetail(c.detail)), 80) : "";
  const label = /block/.test(c.state) && short ? `${l.label}: ${short}` : short ? `${l.label} (${short})` : l.label;
  // The duration rides with the label: a separate column would sit past the longest reason and get cut.
  return [th.fg(l.color, l.icon), th.fg("text", c.name), th.fg(l.color, label) + (c.ms ? th.fg("dim", ` ${duration(c.ms)}`) : "")];
}

/** The first sentence of the runtime's remediation, for the "fix:" line. */
const firstSentence = (s: string) => shortenIds(s).split(/(?<=\.)\s+/)[0]!.replace(/\.$/, "");

function followCard(st: J, v: ResultView, th: Th): Card {
  const phases = o(st.phases) as Record<string, PhaseState>;
  const shown = SHOWN_PHASES(phases);
  const kind = (s(st.kind) ?? "").toLowerCase();
  const isWorkflow = !kind || /workflow|implement|ticket/.test(kind);
  const failed = shown.some(([, p]) => p === "failed") || !!st.stopped || Object.values(o(st.checks)).some((c: any) => stateLook(c.status).color === "error");
  const active = shown.some(([, p]) => p === "active");
  const done = shown.filter(([, p]) => p === "done").length;
  const allDone = isWorkflow ? done === shown.length && shown.length > 0 : true;
  const state = failed ? "failed" : v.isPartial || active ? "running" : v.details.ended === false ? "paused" : allDone ? "succeeded" : "waiting";
  const look = stateLook(state);
  const run = shortId(s(st.run) ?? "?");
  const span = Date.parse(s(st.lastAt) ?? "") - Date.parse(s(st.firstAt) ?? "");
  const elapsed = st.elapsedMs ?? (Number.isFinite(span) && span > 0 ? span : undefined);
  const meta = [elapsed ? duration(elapsed) : "", typeof st.costUsd === "number" ? money(st.costUsd) : ""].filter(Boolean).join(" · ");
  const title = `${kind && !isWorkflow ? kind : "run"} ${run}`;
  const head = `${th.fg(look.color, look.icon)} ${th.fg("accent", th.bold(title))} ${th.fg(look.color, v.isPartial ? "following" : look.label)}${meta ? ` ${th.fg("dim", meta)}` : ""}`;
  const body: string[] = [];
  const reason = s(st.stopped);
  const split = reason ? splitReason(reason) : { checks: [], rest: "" };
  // Checks: from events, then any the stop reason names that no event did.
  const checks = new Map<string, { name: string; state: string; detail?: string; ms?: number }>();
  for (const [name, c] of Object.entries(o(st.checks))) checks.set(name, { name, state: s(c.status) ?? "?", detail: s(c.reason), ms: c.ms });
  for (const c of split.checks) checks.set(c.name, { ...checks.get(c.name), ...c, ms: checks.get(c.name)?.ms });
  const scouts = Object.entries(o(st.scouts)).map(([area, sc]: [string, any]) => ({ name: area, state: s(sc.state) ?? "?", detail: s(sc.reason), ms: sc.ms }));
  let foot: string;
  if (isWorkflow) {
    body.push(...(v.expanded ? tree(shown.map(([p, ps]) => phaseRow(p, ps, th)), th) : [phaseBar(phases, th)]));
    body.push(progressBar(done, shown.length, th));
    if (checks.size) body.push(section("Checks"), ...windowed(tree(columns([...checks.values()].map((c) => checkRow(c, th)), 1), th), v, th, 6));
    foot = `${done}/${shown.length} phases`;
  } else if (/scout|explor/.test(kind)) {
    const ok = scouts.filter((c) => stateLook(c.state).color === "success").length;
    body.push(...(scouts.length ? windowed(tree(columns(scouts.map((c) => checkRow(c, th)), 1), th), v, th) : [th.fg("dim", v.isPartial ? "scouts running…" : "no scout results seen")]));
    const plan = o(st.plan);
    if (plan.id) {
      const by = s(plan.approvedBy);
      const appr = !by ? th.fg("dim", "not approved yet") : by.startsWith("policy:") ? th.fg("success", `${ICON.success} approved by policy`) : th.fg("warning", `${ICON.warn} approved by ${by}`);
      body.push(`${th.fg("muted", "plan")} ${th.fg("accent", sid(plan.id))} ${th.fg("dim", `hash ${h8(plan.hash)}`)} ${appr}`);
    }
    foot = `${ok}/${scouts.length} scouts${plan.id ? ` · plan ${sid(plan.id)}` : ""}`;
  } else {
    const list = [...checks.values()];
    const passed = list.filter((c) => stateLook(c.state).color === "success").length;
    body.push(...(list.length ? windowed(tree(columns(list.map((c) => checkRow(c, th)), 1), th), v, th, 8) : [th.fg("dim", v.isPartial ? "checks running…" : "no check results seen")]));
    foot = `${passed}/${list.length} passed`;
  }
  const pr = s(v.details.pr);
  if (pr) body.push(`${th.fg("success", ICON.pr)} ${th.fg("accent", pr)} ${th.fg("dim", "(merge is yours)")}`);
  if (reason && !split.checks.length) body.push(...failureLines({ headline: `stopped: ${split.rest || reason}` }, th).map((l) => clip(l, 200)));
  const fix = fixOf(s(st.remediation), [...checks.values()].map((c) => c.detail ?? ""), split.rest);
  if (fix) body.push(`${th.fg("muted", "fix:")} ${th.fg("dim", clip(shortenIds(fix), 120))}`);
  if (v.expanded && reason) body.push(section("Runtime reason"), ...wrap(shortenIds(reason), 100).map((l) => th.fg("dim", l)));
  if (v.expanded && st.last) body.push(th.fg("dim", `last event: ${st.last} (${st.events ?? 0} events)`));
  if (v.expanded && !v.isPartial) {
    const tail = v.text.split("\n").filter((l) => l && !/^(run \S+$|\[.\] |last event: )/.test(l));
    if (tail.length) body.push(section("Output"), ...tail.slice(0, 40).map((l) => th.fg("dim", shortenIds(l))));
  }
  foot = [foot, v.isPartial ? (v.hint ?? "") : `lu run audit ${run}`].filter(Boolean).join(" · ");
  return { head, body, foot, tone: failed ? "error" : "normal" };
}

function phaseRow(p: string, ps: PhaseState, th: Th): string {
  const [mark, color] = ps === "done" ? [ICON.success, "success"] : ps === "failed" ? [ICON.failed, "error"] : ps === "active" ? [ICON.executing, "accent"] : [ICON.pending, "dim"];
  return `${th.fg(color, mark)} ${th.fg(ps === "pending" ? "dim" : "text", p)}`;
}

function runListCard(list: J[], v: ResultView, th: Th): Card {
  const now = v.now ?? Date.now();
  const rows = list.map((r) => {
    const m = o(r.metadata);
    const state = s(r.state) ?? s(r.status) ?? "?";
    const look = stateLook(state);
    const cost = [m.cost_usd, r.cost_usd].find((x) => typeof x === "number") as number | undefined;
    return [
      th.fg(look.color, look.icon),
      th.fg("text", sid(r.id ?? r.run_id)),
      th.fg("muted", s(m.kind) ?? s(r.kind) ?? "run"),
      th.fg(look.color, look.label),
      th.fg("dim", s(m.ticket_id) ? `ticket ${sid(m.ticket_id)}` : ""),
      th.fg("dim", relTime(s(r.created_at), now)),
      th.fg("dim", money(cost)),
    ];
  });
  const tally = new Map<string, number>();
  for (const r of list) {
    const l = stateLook(s(r.state) ?? s(r.status) ?? "?");
    tally.set(l.icon, (tally.get(l.icon) ?? 0) + 1);
  }
  const head = `${th.fg("accent", ICON.brand)} ${th.fg("accent", th.bold("runs"))} ${th.fg("muted", `${list.length} in this project`)}`;
  return { head, body: windowed(columns(rows), v, th, 8), foot: [...tally].map(([i, n]) => `${n} ${i}`).join(" ") };
}

function scoutingCard(j: J, v: ResultView, th: Th): Card {
  const state = s(j.state) ?? "?";
  const look = stateLook(state);
  const cost = o(j.usage).cost_usd;
  const scouts = arr(j.scouts).map(o);
  const head = `${th.fg(look.color, look.icon)} ${th.fg("accent", th.bold(`scouting ${sid(j.id)}`))} ${th.fg("muted", `${scouts.length} scout${scouts.length === 1 ? "" : "s"}`)}${th.fg("dim", ` · ${look.label}${typeof cost === "number" ? ` · ${money(cost)}` : ""}`)}`;
  const rows = columns(
    scouts.map((sc) => {
      const l = stateLook(s(sc.state) ?? "?");
      return [th.fg(l.color, l.icon), th.fg("text", s(sc.area) ?? "?"), th.fg("dim", clip(shortenIds(s(sc.reason) ?? l.label), 70))];
    }),
    1,
  );
  const ok = scouts.filter((sc) => stateLook(s(sc.state) ?? "?").icon === ICON.success).length;
  const body = [...windowed(tree(rows, th), v, th)];
  let foot = `${ok} ${ICON.success} ${scouts.length - ok} ${ICON.failed}`;
  if (j.plan_id) {
    const appr = s(o(j.approval).state) ?? s(j.approval_state);
    body.push(`${th.fg("muted", "plan")} ${th.fg("accent", sid(j.plan_id))} ${th.fg("dim", `hash ${h8(j.plan_hash)}`)}${appr ? ` ${badge(appr, th)}` : th.fg("dim", " · not approved yet")}`);
    foot = `plan ${sid(j.plan_id)} proposed · ${foot}${appr ? "" : ` · next: lu approve-policy ${sid(j.plan_id)}`}`;
  } else body.push(th.fg("dim", "no plan yet"));
  return { head, body, foot, tone: look.color === "error" ? "error" : "normal" };
}

function planCard(j: J, v: ResultView, th: Th): Card {
  const tasks = arr(j.tasks).map(o);
  const paths = [...new Set(tasks.flatMap((t) => arr(t.paths).map(String)))];
  const criteria = tasks.flatMap((t) => arr(t.acceptance_criteria).map(String));
  const b = o(j.budgets);
  const base = Object.values(o(j.base_commits)).map(h8).join(", ") || "-";
  const head = `${th.fg("accent", ICON.brand)} ${th.fg("accent", th.bold(`plan ${sid(j.id)}`))} ${th.fg("dim", `rev ${s(j.revision) ?? "?"} · hash ${h8(j.hash)} · base ${base}`)}`;
  const body = [section(`Paths (${paths.length})`), ...windowed(tree(paths, th), v, th)];
  if (criteria.length) body.push(section(`Criteria (${criteria.length})`), ...windowed(criteria.map((c) => `${th.fg("dim", "•")} ${clip(shortenIds(c), 100)}`), v, th, 3));
  const cost = typeof b.cost_usd_micros === "number" ? money(b.cost_usd_micros / 1e6) : "?";
  body.push(`${th.fg("muted", "budget")} ${th.fg("dim", `${cost} · ${s(b.max_workers) ?? "?"} workers · ${s(b.max_attempts) ?? "?"} attempts · ${duration(Number(b.timeout_seconds) * 1000) || "?"}`)}`);
  return { head, body, foot: `approve: lu approve-policy ${sid(j.id)}` };
}

function checkRows(results: J[], th: Th): { rows: string[]; passed: number; ms: number } {
  let ms = 0;
  const cells = results.map((r) => {
    const st = s(r.status) ?? "?";
    const l = stateLook(st);
    const span = Date.parse(s(r.finished_at) ?? "") - Date.parse(s(r.started_at) ?? "");
    const d = Number.isFinite(span) ? span : Number(r.duration_ms) || undefined;
    if (d) ms += d;
    return [th.fg(l.color, l.icon), th.fg("text", s(r.recipe_id) ?? s(r.id) ?? "?"), th.fg(l.color, l.label), th.fg("dim", duration(d)), th.fg("dim", clip(shortenIds(s(r.reason) ?? ""), 60))];
  });
  return { rows: tree(columns(cells, 1), th), passed: results.filter((r) => r.status === "passed").length, ms };
}

function baselineCard(list: J[], v: ResultView, th: Th): Card {
  const now = v.now ?? Date.now();
  if (!list.length) return { head: th.fg("dim", `${ICON.waiting} no baselines yet`), body: [], bare: true };
  const at = (b: J) => s(b.recorded_at) ?? s(b.finished_at) ?? s(b.created_at) ?? "";
  const b = [...list].sort((x, y) => at(y).localeCompare(at(x)))[0]!;
  const results = arr(b.results).map(o);
  const look = stateLook(s(b.status) ?? "?");
  const c = checkRows(results, th);
  const ago = relTime(at(b), now);
  const head = `${th.fg(look.color, look.icon)} ${th.fg("accent", th.bold("checks"))} ${th.fg("muted", `baseline @${h8(o(b.identity).commit ?? b.commit)}`)}${ago ? th.fg("dim", ` · ${ago} ago`) : ""}`;
  const failing = results.length - c.passed;
  return {
    head,
    body: windowed(c.rows, v, th, 8),
    foot: [`${c.passed}/${results.length} passed`, duration(c.ms), failing ? `${failing} failing` : "", list.length > 1 ? `${list.length - 1} older` : ""].filter(Boolean).join(" · "),
    tone: failing || look.color === "error" ? "error" : "normal",
  };
}

function candidateCard(j: J, v: ResultView, th: Th): Card {
  const e = o(j.evidence);
  const c = o(e.candidate);
  const rv = o(e.review);
  const u = o(j.usage);
  const results = arr(e.results).map(o);
  const look = stateLook(s(e.status) ?? "?");
  const ch = checkRows(results, th);
  const head = `${th.fg(look.color, look.icon)} ${th.fg("accent", th.bold(`candidate ${h8(c.hash)}`))} ${th.fg(look.color, look.label)} ${th.fg("dim", `plan ${h8(c.plan_hash)}`)}`;
  const body = [section("Checks"), ...windowed(ch.rows, v, th, 8)];
  if (rv.verdict) body.push(`${th.fg("muted", "review")} ${badge(s(rv.verdict)!, th)}${arr(rv.findings).length ? th.fg("dim", ` · ${arr(rv.findings).length} finding(s)`) : ""}`);
  const cost = typeof u.cost_usd_micros === "number" ? `${money(u.cost_usd_micros / 1e6)}${typeof u.cost_budget_usd_micros === "number" ? ` of ${money(u.cost_budget_usd_micros / 1e6)}` : ""}` : "";
  return {
    head,
    body,
    foot: [`${ch.passed}/${results.length} passed`, duration(ch.ms), cost, u.attempts !== undefined ? `attempt ${s(u.attempts)}/${s(u.max_attempts) ?? "?"}` : ""].filter(Boolean).join(" · "),
    tone: look.color === "error" || ch.passed < results.length ? "error" : "normal",
  };
}

const bare = (head: string): Card => ({ head, body: [], bare: true });

/** The card for a lu_runtime result. */
export function resultCard(v: ResultView, th: Th): Card {
  const d = v.details;
  if (d.state) return followCard(o(d.state), v, th);
  // Dogfood through the sentinel: only a filed ticket is a card with the bug; a deferred one is a warning.
  const sent = o(d.sentinel);
  if (sent.action === "deferred") return bare(`${th.fg("warning", `${ICON.warn} not filed yet`)} ${th.fg("dim", "hourly cap reached; kept in the ledger, /luuna-today lists it")}`);
  if (sent.action === "occurrence") return bare(`${th.fg("dim", `${ICON.dot} already filed`)} ${th.fg("accent", s(sent.ticket) ? shortId(s(sent.ticket)!) : "?")} ${th.fg("dim", "· occurrence recorded")}`);
  if (sent.action === "failed") return { head: `${th.fg("error", `${ICON.failed} dogfood not filed`)} ${clip(shortenIds(s(sent.error) ?? "unknown error"), 100)}`, body: [], bare: true };
  if (d.id && /^Filed dogfood/.test(v.text)) {
    const title = v.text.replace(/^Filed dogfood ticket \S+: /, "");
    return bare(`${th.fg("warning", ICON.bug)} ${th.fg("muted", "filed")} ${th.fg("accent", s(d.id)!)} ${th.fg("dim", ICON.dot)} ${clip(title, 90)}`);
  }
  if (v.isPartial) return bare(th.fg("dim", `${ICON.executing} working…`));
  const refused = s(d.refused);
  if (refused && ["not-allowlisted", "usage", "run-kind", "scout-follow", "forbidden", "autonomy"].includes(refused)) {
    const lines = v.text.split("\n").filter(Boolean);
    const retry = d.retry ? `retry: ${JSON.stringify(d.retry)}` : lines.find((l) => l.startsWith("retry: "));
    const headline = firstSentence(lines[0] ?? "refused").replace(/`/g, "");
    let fix: string | undefined;
    try {
      fix = retry ? `lu ${(JSON.parse(retry.slice(7)).args as string[]).map(shortArg).join(" ")}` : undefined;
    } catch {
      fix = undefined;
    }
    const body = v.expanded ? lines.slice(1).filter((l) => l !== retry).map((l) => th.fg("dim", shortenIds(l))) : [];
    return { head: `${th.fg("warning", ICON.warn)} ${th.fg("warning", "refused")} ${clip(shortenIds(headline), 100)}`, body, foot: fix ? `try: ${fix}` : undefined, tone: "normal", bare: !fix && !body.length };
  }
  if (v.isError || d.refused || d.forbidden) {
    const f = failureOf(v.text);
    const [head, ...why] = failureLines({ headline: f.headline, why: f.why }, th);
    const body = why.map((l) => l.replace(/^ {2}/, ""));
    if (v.expanded) body.push(section("Output"), ...v.text.split("\n").map((l) => th.fg("dim", shortenIds(l))));
    return { head: head!, body, foot: f.fix ? `fix: ${f.fix}` : undefined, tone: "error" };
  }
  const args = arr(d.args).map(String);
  const verb = parseRuntimeArgs(args).verb.join(" ");
  const j = d.json;
  const delegated = typeof d.delegated === "string" ? th.fg("warning", `${ICON.warn} ${d.delegated}`) : undefined;
  let card: Card;
  switch (verb) {
    case "run list": card = runListCard((Array.isArray(j) ? j : arr(o(j).runs)).map(o), v, th); break;
    case "run show": {
      const r = runListCard([o(j)], v, th);
      card = bare(r.body[0] ?? r.head);
      break;
    }
    case "scouting": card = scoutingCard(o(j), v, th); break;
    case "plan show": card = planCard(o(j), v, th); break;
    case "baselines": case "baseline list": card = baselineCard((Array.isArray(j) ? j : arr(o(j).baselines)).map(o), v, th); break;
    case "candidate": case "run candidate": card = candidateCard(o(j), v, th); break;
    case "health": {
      const look = stateLook(s(o(j).status) ?? "?");
      card = bare(`${th.fg(look.color, `${look.icon} ${look.label}`)} ${th.bold("runtime")} ${th.fg("dim", `build ${h8(o(j).build_identity)} · Pi ${s(o(j).pi_version) ?? "?"}`)}`);
      break;
    }
    case "approve-policy": card = bare(`${th.fg("success", `${ICON.success} approved by policy`)} ${th.fg("dim", `plan ${sid(args[1])}`)}`); break;
    case "plan approve": card = bare(delegated ?? th.fg("success", `${ICON.success} plan ${sid(args[2])} approved`)); return card;
    default: {
      const [first, ...rest] = v.text.split("\n").filter((l) => !/^more: lu /.test(l));
      const head = `${th.fg("success", ICON.success)} ${shortenIds(first ?? "ok").replace(/^lu [^:]+: /, `${verb}: `)}`;
      if (!rest.length) return bare(head);
      card = { head, body: v.expanded ? rest.map((l) => th.fg("dim", shortenIds(l))) : [th.fg("dim", `+${rest.length} line(s)${v.hint ? ` (${v.hint})` : ""}`)] };
    }
  }
  // No approval policy: approve-policy would fail, so the footer says what does work.
  if (d.noPolicy && (verb === "plan show" || verb === "scouting")) card = { ...card, foot: "no approval policy · set one (owner) or approver in luuna.json" };
  if (delegated) card = { ...card, bare: false, body: [delegated, ...card.body] };
  if (typeof d.aliased === "string") card = { ...card, bare: false, body: [th.fg("dim", `${ICON.sep} ${shortenIds(d.aliased).replace(/`/g, "")}`), ...card.body] };
  if (v.expanded && !card.bare && !card.foot) card.foot = `full answer: lu ${args.map(shortArg).join(" ")}`;
  return card;
}

/** The card as plain lines (head, indented body, foot): the non-TUI fallback and the tests' view. */
export function resultLines(v: ResultView, th: Th): string[] {
  return cardText(resultCard(v, th), th);
}

export { waitingFor, bullets };
