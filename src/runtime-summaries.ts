/**
 * Verb-specific, model-facing summaries of runtime JSON answers (lu_runtime).
 *
 * The model sees only the tool's text, never `details`, so each summary carries the fields the agent
 * needs to act (commit, hash, policy revision, PR url, verdict, ...), stays under ~15 lines, and ends
 * with "more: lu <args>" for the full answer. Shapes are the real `lu <verb> --json` answers
 * (test/real-runtime-json.ts). Unknown verbs get their top-level scalar fields.
 */
import { parseRuntimeArgs } from "./runtime-client.ts";

type J = Record<string, any>;
const MAX_LINES = 15;

const o = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
const s = (v: unknown): string | undefined => (typeof v === "string" && v ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : undefined);
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** "sha256:abcdef12…" or a git sha -> the first 8 hex characters. */
export function h8(v: unknown): string {
  const t = s(v);
  return t ? t.replace(/^sha256:/, "").slice(0, 8) : "-";
}

/** Age of an ISO time relative to now: 45s, 12m, 3h, 2d. */
export function ageOf(at: unknown, now: number): string {
  const t = Date.parse(s(at) ?? "");
  if (!Number.isFinite(t)) return "?";
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86_400)}d`;
}

const usd = (micros: unknown) => (typeof micros === "number" ? `$${(micros / 1e6).toFixed(2)}` : undefined);
const join = (xs: unknown[], max = 6) => {
  const list = xs.map((x) => s(x) ?? JSON.stringify(x));
  return list.length ? list.slice(0, max).join(", ") + (list.length > max ? ` (+${list.length - max} more)` : "") : "(none)";
};

function finish(head: string, lines: string[], args: string[]): string {
  const body = lines.filter((l) => l !== "");
  const cut = body.length > MAX_LINES - 2 ? [...body.slice(0, MAX_LINES - 3), `… ${body.length - (MAX_LINES - 3)} more line(s)`] : body;
  return [head, ...cut, `more: lu ${args.join(" ")}`].join("\n");
}

function health(j: J): string[] {
  return [`status: ${s(j.status) ?? "?"} · build ${h8(j.build_identity)} · Pi ${s(j.pi_version) ?? "?"}${j.pi_minimum_version ? ` (min ${j.pi_minimum_version})` : ""}`];
}

function baselines(list: any[], now: number): string[] {
  if (!list.length) return ["No baselines for this project. Start one with lu_runtime {args:[\"baseline\",\"<project>\"]}."];
  const at = (b: J) => s(b.recorded_at) ?? s(b.finished_at) ?? s(b.created_at) ?? arr(b.results).map((r) => s(o(r).finished_at) ?? "").sort().pop() ?? "";
  const sorted = [...list].map(o).sort((a, b) => at(b).localeCompare(at(a)));
  const out = [`${list.length} baseline(s), newest first:`];
  for (const b of sorted.slice(0, 3)) {
    const commit = s(o(b.identity).commit) ?? s(b.commit);
    const failing = arr(b.results).map(o).filter((r) => r.status && r.status !== "passed").map((r) => `${r.recipe_id}=${r.status}`);
    out.push(`- ${s(b.status) ?? "?"} · commit ${h8(commit)} · manifest rev ${s(b.manifest_revision) ?? "?"} · ${ageOf(at(b), now)} ago · ${failing.length ? `failing: ${join(failing, 4)}` : `${arr(b.required_checks).length || arr(b.results).length} check(s), none failing`}`);
  }
  return out;
}

function policy(j: J): string[] {
  const p = o(j.policy);
  if (!j.policy) return [`No approval policy (revision ${s(j.revision) ?? "0"}). approve-policy refuses every plan here; a person writes one with lu set-approval-policy.`];
  return [
    `revision ${s(j.revision)} · hash ${h8(j.hash)} · acknowledged by ${s(j.acknowledged_by) ?? "?"}`,
    `repos: ${join(arr(p.repositories))}`,
    `allowed: ${join(arr(p.allowed_paths))} · forbidden: ${join(arr(p.forbidden_paths))}${arr(p.forbid).length ? ` · forbid: ${join(arr(p.forbid))}` : ""}`,
    `budgets: cost $${s(p.max_cost_usd) ?? "?"} · attempts ${s(p.max_attempts) ?? "?"} · workers ${s(p.max_workers) ?? "?"} · repairs ${s(p.max_repairs) ?? "?"}${p.require_passing_baseline ? " · passing baseline required" : ""}`,
    `expires: ${s(p.expires_at) ?? "never"}`,
  ];
}

function runRow(r: J, now: number): string {
  const m = o(r.metadata);
  const cost = [m.cost_usd, r.cost_usd].find((v) => typeof v === "number");
  return [
    s(r.id) ?? s(r.run_id) ?? "?",
    s(m.kind) ?? s(r.kind) ?? "run",
    s(r.state) ?? s(r.status) ?? "?",
    s(m.ticket_id) ? `ticket ${m.ticket_id}` : "",
    s(m.plan_id) ? `plan ${m.plan_id}` : "",
    `${ageOf(r.created_at, now)} old`,
    cost !== undefined ? `$${(cost as number).toFixed(2)}` : "",
  ].filter(Boolean).join(" · ");
}

function runList(list: any[], now: number): string[] {
  const sorted = [...list].map(o).sort((a, b) => (s(b.created_at) ?? "").localeCompare(s(a.created_at) ?? ""));
  return [`${list.length} run(s), newest first:`, ...sorted.slice(0, 10).map((r) => `- ${runRow(r, now)}`)];
}

function planShow(j: J): string[] {
  const tasks = arr(j.tasks).map(o);
  const paths = [...new Set(tasks.flatMap((t) => arr(t.paths)))];
  const criteria = tasks.flatMap((t) => arr(t.acceptance_criteria));
  const b = o(j.budgets);
  const base = Object.entries(o(j.base_commits)).map(([repo, c]) => `${repo}@${h8(c)}`);
  return [
    `plan ${s(j.id)} rev ${s(j.revision) ?? "?"} · hash ${s(j.hash) ?? "?"}`,
    `ticket ${s(j.ticket_id) ?? "?"} · base ${join(base)}`,
    `paths: ${join(paths, 8)}`,
    `checks: ${join(arr(j.required_checks).map((c) => s(o(c).id) ?? c), 8)}`,
    `budgets: workers ${s(b.max_workers) ?? "?"} · attempts ${s(b.max_attempts) ?? "?"} · timeout ${s(b.timeout_seconds) ?? "?"}s · cost ${usd(b.cost_usd_micros) ?? "?"}`,
    `criteria (${criteria.length}):`,
    ...criteria.slice(0, 4).map((c) => `- ${String(c).slice(0, 160)}`),
  ];
}

function scouting(j: J): string[] {
  const out = [`scouting ${s(j.id) ?? "?"} · ${s(j.state) ?? "?"} · ticket ${s(j.ticket_id) ?? "?"}${o(j.usage).cost_usd !== undefined ? ` · $${Number(o(j.usage).cost_usd).toFixed(2)}` : ""}`];
  for (const sc of arr(j.scouts).map(o)) out.push(`- ${s(sc.area) ?? "?"}: ${s(sc.state) ?? "?"}${s(sc.reason) ? ` (${sc.reason})` : ""}`);
  out.push(j.plan_id ? `plan ${s(j.plan_id)} · hash ${s(j.plan_hash) ?? "?"}` : "no plan yet");
  if (j.approval !== undefined || j.approval_state !== undefined) out.push(`approval: ${s(o(j.approval).state) ?? s(j.approval_state) ?? JSON.stringify(j.approval)}`);
  else if (j.plan_id) out.push(`approval: not recorded here; next lu_runtime {args:["approve-policy","${s(j.plan_id)}"]}`);
  return out;
}

function publication(j: J): string[] {
  const out = [`publication ${s(j.publication_state) ?? s(j.state) ?? "?"} · run ${s(j.run_id) ?? "?"} · candidate ${h8(j.candidate_hash)}`];
  for (const [repo, r] of Object.entries(o(j.repositories))) {
    const x = o(r);
    const ci = o(x.ci);
    out.push(`- ${repo}: PR ${s(o(x.pull_request).url) ?? "(none)"} · push ${s(x.push) ?? "?"} · CI ${s(ci.state) ?? "?"}${s(ci.reason) ? ` (${ci.reason})` : ""} · merged ${o(x.merge).merged === true ? "yes" : "no"}`);
  }
  if (!Object.keys(o(j.repositories)).length) for (const [repo, url] of Object.entries(o(o(j.contract).pull_request_urls))) out.push(`- ${repo}: PR ${s(url)}`);
  return out;
}

function candidate(j: J): string[] {
  const e = o(j.evidence);
  const c = o(e.candidate);
  const results = arr(e.results).map(o);
  const failed = results.filter((r) => r.status !== "passed");
  const rv = o(e.review);
  const u = o(j.usage);
  return [
    `candidate ${s(c.hash) ?? "?"} · ${s(e.status) ?? "?"} · plan ${h8(c.plan_hash)}`,
    `commits: ${join(Object.entries(o(c.repository_commits)).map(([r, x]) => `${r}@${h8(x)}`))}`,
    `checks: ${results.length - failed.length} passed, ${failed.length} failed${failed.length ? ` (${join(failed.map((r) => `${r.recipe_id}=${r.status}`))})` : ""}`,
    `review: ${s(rv.verdict) ?? "not yet"}${arr(rv.findings).length ? ` · ${arr(rv.findings).length} finding(s)` : ""}`,
    `usage: attempts ${s(u.attempts) ?? "?"}/${s(u.max_attempts) ?? "?"} · repairs ${s(u.repairs) ?? "?"}/${s(u.max_repairs) ?? "?"} · cost ${usd(u.cost_usd_micros) ?? "?"} of ${usd(u.cost_budget_usd_micros) ?? "?"}`,
  ];
}

function home(j: J): string[] {
  const projects = arr(j.projects).map(o);
  const out = [`${projects.length} project(s)${arr(j.blockers).length ? ` · ${arr(j.blockers).length} blocker(s)` : ""}:`];
  for (const p of projects.slice(0, 10)) {
    const repos = arr(p.repositories).map(o);
    const ready = repos.every((r) => o(r.baseline).status === "passed" && !r.prerequisite);
    const bl = repos.map((r) => `${s(o(r.baseline).status) ?? "no baseline"}@${h8(o(r.baseline).commit)}`);
    out.push(`- ${s(p.id)}: ${ready ? "ready" : "not ready"} (baseline ${join(bl, 3)}) · ${s(p.active_workflows) ?? 0} active workflow(s) · ${s(p.tickets) ?? 0} ticket(s)`);
  }
  for (const b of arr(j.blockers).slice(0, 3)) out.push(`blocker: ${s(o(b).message) ?? s(o(b).reason) ?? JSON.stringify(b)}`);
  return out;
}

function scalars(j: J): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(j)) {
    if (v === null || typeof v === "object") continue;
    out.push(`${k}: ${String(v).slice(0, 200)}`);
  }
  if (!out.length) out.push(`(fields: ${Object.keys(j).slice(0, 12).join(", ") || "none"})`);
  return out;
}


/** Event types that carry a verdict: shown first, with their reasons. */
const VERDICT = /^(scouting\.(scout_finished|plan_proposed|settled|failed)|candidate\.(check_finished|review_finished|validation_finished)|review\.(finished|verdict)|plan\.(ready|approved|rejected)|publication\.(pr_opened|published|failed)|workflow\.hands_off_stopped|run\.(failed|cancelled|canceled|completed|interrupted))$/;

function eventVerdict(e: J): string {
  const p = o(e.payload);
  const r = o(p.result);
  const rv = o(p.review);
  const bits = [
    s(p.area) ?? s(r.recipe_id) ?? s(p.recipe_id) ?? s(p.repository_id),
    s(p.state) ?? s(r.status) ?? s(rv.verdict) ?? s(p.verdict),
    s(p.reason) ?? s(r.reason) ?? (arr(rv.findings).length ? `${arr(rv.findings).length} finding(s)` : undefined),
    s(p.url) ?? (s(p.plan_hash) ? `plan hash ${h8(p.plan_hash)}` : undefined),
  ].filter(Boolean);
  return `#${s(e.sequence) ?? "?"} ${s(e.type) ?? "?"}${bits.length ? `: ${bits.join(" · ")}` : ""}`;
}

function runEvents(list: any[]): string[] {
  const events = list.map(o);
  const counts = new Map<string, number>();
  for (const e of events) counts.set(s(e.type) ?? "?", (counts.get(s(e.type) ?? "?") ?? 0) + 1);
  const verdicts = events.filter((e) => VERDICT.test(s(e.type) ?? ""));
  // Problems (invalid, failed, rejected, a reason given) before the routine verdicts.
  const bad = (e: J) => /invalid|fail|reject|error|cancel|stopped/i.test(JSON.stringify(e.payload ?? "")) || !!s(o(e.payload).reason);
  const ordered = [...verdicts.filter(bad), ...verdicts.filter((e) => !bad(e))];
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} ${n}`);
  return [
    `${events.length} event(s); by kind: ${top.join(", ")}${counts.size > 6 ? `, +${counts.size - 6} more kinds` : ""}`,
    ...(ordered.length ? ordered.slice(0, 9).map((e) => `- ${eventVerdict(e)}`) : ["no verdict events yet"]),
    ...(ordered.length > 9 ? [`… ${ordered.length - 9} more verdict event(s)`] : []),
  ];
}

function runAudit(j: J): string[] {
  const run = o(j.run);
  const sum = o(j.summary);
  const integ = o(j.integrity);
  const gates = arr(j.gates).map(o);
  const failed = gates.filter((g) => g.status !== "passed");
  const tally = new Map<string, number>();
  for (const g of gates) tally.set(`${g.gate}=${g.status}`, (tally.get(`${g.gate}=${g.status}`) ?? 0) + 1);
  const out = [
    `${s(run.kind) ?? "run"} ${s(run.id) ?? "?"} · ${s(run.state) ?? "?"} · ${Math.round(Number(j.duration_ms ?? 0) / 1000)}s · ${s(j.event_count) ?? "?"} events · integrity ${integ.ok === false ? "BROKEN" : "ok"}`,
    `issues: ${s(sum.errors) ?? 0} error(s), ${s(sum.warnings) ?? 0} warning(s) · gates: ${gates.length - failed.length} passed, ${failed.length} not passed`,
  ];
  for (const i of arr(j.issues).map(o).slice(0, 5)) out.push(`- ${s(i.severity) ?? "issue"} #${s(i.sequence) ?? "?"} ${s(i.event) ?? ""}: ${s(i.summary) ?? ""}`);
  for (const g of failed.slice(0, 4)) out.push(`- gate ${s(g.gate)} ${s(g.status)} #${s(g.sequence) ?? "?"}: ${s(g.summary) ?? ""}`);
  out.push(`gates: ${[...tally.entries()].map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join(", ") || "(none)"}`);
  const agents = arr(j.agents).map(o).map((a) => `${s(a.role)}${a.model ? ` (${a.provider}/${a.model})` : ""}${a.sandbox ? ` sandbox ${a.sandbox}` : ""}`);
  if (agents.length) out.push(`agents: ${agents.join(", ")}`);
  out.push("(flow and gantt diagrams omitted; they are in the full answer)");
  return out;
}
const KNOWN = new Set(["health", "baselines", "baseline list", "approval-policy", "run list", "run show", "plan show", "scouting", "publication", "candidate", "run candidate", "home", "run events", "run audit"]);

/** Whether verbSummary has a verb-specific summary for these args. */
export function hasVerbSummary(args: string[]): boolean {
  return KNOWN.has(parseRuntimeArgs(args).verb.join(" "));
}

/** Top-level scalar fields of an object answer (the fallback for other verbs), at most 10 lines. */
export function scalarLines(json: unknown): string[] {
  return Array.isArray(json) || !json || typeof json !== "object" ? [] : scalars(o(json)).slice(0, 10);
}

/** The model-facing summary for this verb's JSON answer. */
export function verbSummary(args: string[], json: unknown, now = Date.now()): string {
  const { verb } = parseRuntimeArgs(args);
  const v = verb.join(" ");
  const j = o(json);
  const head = `lu ${v}:`;
  switch (v) {
    case "health": return finish(head, health(j), args);
    case "baselines": case "baseline list": return finish(head, baselines(Array.isArray(json) ? json : arr(j.baselines), now), args);
    case "approval-policy": return finish(head, policy(j), args);
    case "run list": return finish(head, runList(Array.isArray(json) ? json : arr(j.runs), now), args);
    case "run show": return finish(head, [runRow(j, now), `updated ${ageOf(j.updated_at, now)} ago · revision ${s(j.revision) ?? "?"}`], args);
    case "plan show": return finish(head, planShow(j), args);
    case "scouting": return finish(head, scouting(j), args);
    case "publication": return finish(head, publication(j), args);
    case "candidate": case "run candidate": return finish(head, candidate(j), args);
    case "home": return finish(head, home(j), args);
    case "run events": return finish(head, runEvents(Array.isArray(json) ? json : arr(j.events)), args);
    case "run audit": return finish(head, runAudit(j), args);
  }
  if (Array.isArray(json)) {
    const rows = json.slice(0, 10).map((x) => {
      const r = o(x);
      return `- ${[s(r.id) ?? s(r.run_id) ?? "?", s(r.state) ?? s(r.status), s(r.title) ?? s(r.name)].filter(Boolean).join(" · ")}`;
    });
    return finish(`${head} ${json.length} item(s)`, rows, args);
  }
  return finish(head, scalars(j), args);
}
