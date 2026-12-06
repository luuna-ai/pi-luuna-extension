/**
 * Live-trial fixes (round 1, 2026-12-06), one test per bug, with the run states the real
 * `lu run list --json` returned (luuna-domain RunState).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { countActiveRuns, preflightWarnings } from "../src/mode.ts";
import { isExecutingState, isWaitingState, shortId } from "../src/run-states.ts";
import { createRunWatcher, parseRuns, runsListing, statusText, widgetLines, WATCH_KEY } from "../src/runtime-watch.ts";
import { DashboardSession, type DashboardDeps, type DashboardRuntime } from "../src/dashboard.ts";
import { buildView, parseRuns as dashRuns, PLAIN, runtimeLabel, runtimeRefusal, startNav, statusText as dashStatus, type Snapshot } from "../src/dashboard-model.ts";

const NOW = Date.parse("2026-12-06T12:00:00Z");
/** The real mix from the trial (validating moved out; tests add their own): only one run with a live worker. */
const MIX: Record<string, number> = { completed: 82, plan_ready: 22, cancelled: 22, failed: 12, approved: 11, validating: 0, reviewed: 6, testing_blocked: 3, running: 1 };
function realRuns(project = "demo") {
  const out: any[] = [];
  let i = 0;
  for (const [state, n] of Object.entries(MIX)) {
    for (let k = 0; k < n; k++) out.push({ id: `workflow-${String(i++).padStart(8, "0")}abcdef`, project_id: project, state, metadata: { kind: "workflow" }, created_at: "2026-12-06T11:00:00Z" });
  }
  return out;
}

test("bug 1: only executing states count toward the limit; waiting states never block", () => {
  for (const s of ["running", "queued", "exploring", "implementing", "validating", "reviewing"]) assert.ok(isExecutingState(s), s);
  for (const s of ["plan_ready", "approved", "reviewed", "testing_blocked", "discovered", "paused"]) {
    assert.ok(!isExecutingState(s), s);
    assert.ok(isWaitingState(s), s);
  }
  for (const s of ["completed", "cancelled", "failed", "interrupted"]) assert.ok(!isWaitingState(s) && !isExecutingState(s), s);
  const runs = realRuns();
  assert.equal(countActiveRuns(runs), 1);
  assert.equal(countActiveRuns([...runs, ...realRuns("other")], "demo"), 1, "other projects are not counted");
  const w = preflightWarnings({ activeRuns: countActiveRuns(runs) });
  assert.ok(!w.some((x) => /limit \(about|probably at its limit/.test(x) && !/1 run/.test(x)), w.join("\n"));
  assert.match(preflightWarnings({ activeRuns: 4 })[0]!, /probably at its limit \(about 4/);
});

test("bug 1: the watcher's queue ignores waiting runs, and the widget lists executing first", async () => {
  const state = { runs: [...realRuns(), ...[1, 2, 3].map((i) => ({ id: `workflow-e${i}`, project_id: "demo", state: "validating", metadata: { kind: "workflow" } }))] };
  const client: any = {
    problem: undefined,
    health: async () => ({ status: "ok", build_identity: "sha256:abcdef12" }),
    run: async () => ({ ok: true, code: 0, json: state.runs, stdout: "", stderr: "" }),
  };
  const w = createRunWatcher({ client: () => client, project: () => "demo", settings: () => ({ intervalMs: 600_000, wakeAgent: false }) });
  const ui = { widgets: new Map<string, any>(), status: new Map<string, any>() };
  const ctx: any = { hasUI: true, ui: { setWidget: (k: string, v: any) => ui.widgets.set(k, v), setStatus: (k: string, v: any) => ui.status.set(k, v), notify() {} } };
  w.start({ appendEntry() {}, sendMessage() {} } as any, ctx);
  await w.poll();
  assert.equal(w.executing().length, 4, "1 running + 3 validating");
  assert.equal(w.active().length, 4 + 22 + 11 + 6 + 3);
  // 4 executing: a new run waits. Then one finishes: it starts, despite 42 waiting runs.
  let ran = false;
  const p = w.enqueue(async () => (ran = true));
  await new Promise((r) => setImmediate(r));
  assert.equal(ran, false);
  state.runs = state.runs.map((r) => (r.state === "running" ? { ...r, state: "completed" } : r));
  await w.poll();
  assert.equal(await p, true);
  const lines: string[] = ui.widgets.get(WATCH_KEY);
  assert.match(lines[0]!, /◐ 3 executing · ◌ 42 waiting/);
  assert.match(lines[1]!, /validating/);
  assert.ok(lines.length <= 7, lines.join("\n"));
  assert.match(lines.at(-1)!, /\+40 more/);
  assert.equal(ui.status.get(WATCH_KEY), undefined, "the watcher sets no status of its own");
  assert.equal(statusText(w.active()), "3 executing (validating) · 42 waiting");
  const listing = runsListing(parseRuns(state.runs), NOW);
  assert.match(listing, /◐ 3 executing · ◌ 42 waiting · 162 total/);
  assert.match(listing.split("\n")[1]!, /^  ◐ /);
  assert.equal(statusText(parseRuns([{ id: "a", state: "plan_ready" }])), "0 executing · 1 waiting");
  assert.equal(widgetLines(parseRuns([{ id: "a", state: "completed" }]), NOW), undefined);
  w.stop();
});

const ROOT = "/repo/demo";
function snapWith(runs: any[], warnings?: string[]): Snapshot {
  return {
    root: ROOT, bin: "/bin/lu", agent: "agent:pi",
    stores: { tickets: false, memory: false, prompts: false, intent: false },
    ready: { value: [] }, queue: { value: {} }, memory: { value: { records: 0, domains: 0 } }, prompts: { value: [] },
    workflow: { enabled: false, command: "luuna-workflow", diagnostics: [] },
    runtime: { health: { value: { status: "ok", build: "sha256:0f1e2d3c4b5a" } }, runs: dashRuns({ ok: true, code: 0, json: runs, stdout: "", stderr: "" }, ROOT, "demo") },
    ...(warnings ? { warnings } : {}),
  };
}

test("bug 2: /luuna status counts this project's executing runs, like the footer", () => {
  const s = snapWith([...realRuns("demo"), ...realRuns("other")]);
  assert.equal(s.runtime!.runs.value!.length, 159, "other projects are excluded");
  assert.match(dashStatus(s), /Runs\s+1 executing · 42 waiting · 159 in this project/);
});

test("bug 2: the dashboard session resolves the runtime project through read-only verbs", async () => {
  const calls: string[][] = [];
  const rt: DashboardRuntime = {
    problem: undefined,
    health: async () => ({ status: "ok", build_identity: "sha256:feedbeef" }),
    run: async (args) => {
      calls.push(args);
      return { ok: true, code: 0, json: realRuns(), stdout: "", stderr: "" };
    },
  };
  const host: any = { bin: () => "/bin/lu", problem: () => undefined, blocked: () => undefined, root: async () => ROOT, agentName: () => "agent:pi", run: async () => ({ code: 1, stdout: "", stderr: "", timedOut: false }), refresh: async () => undefined, warnings: () => ["Stale build: rebuild"] };
  const deps: DashboardDeps = { pi: { sendUserMessage: () => undefined }, host, hasStore: () => false, settings: () => ({ settings: { workflow: { enabled: false } as any } }), runtime: () => rt };
  const session = new DashboardSession(deps, { mode: "rpc", hasUI: true, cwd: ROOT, ui: { notify() {} } } as any, startNav());
  await session.load();
  for (const c of calls) assert.equal(runtimeRefusal(c), undefined, c.join(" "));
  assert.deepEqual(session.data.snap.warnings, ["Stale build: rebuild"]);
  assert.equal(runtimeRefusal(["projects", "--json"]), undefined);
  assert.equal(runtimeRefusal(["project", "p1", "--json"]), undefined);
  assert.ok(runtimeRefusal(["project", "create", "x"]));
});

test("bug 3: the build shows the hash after sha256:", () => {
  assert.equal(runtimeLabel(snapWith([])), "ok · build 0f1e2d3c");
});

test("bug 4: run ids show the kind separately and the 8-char short id after the kind prefix", () => {
  assert.equal(shortId("exploration-1a2b3c4d5e6f"), "1a2b3c4d");
  assert.equal(shortId("workflow-9f8e7d6c5b4a"), "9f8e7d6c");
  assert.equal(shortId("0123abcd-4567-89ab-cdef-0123456789ab"), "0123abcd");
  const line = runsListing(parseRuns([{ id: "exploration-1a2b3c4d5e6f", state: "exploring", metadata: { kind: "exploration" } }]), NOW).split("\n")[1]!;
  assert.match(line, /^  ◐\s+1a2b3c4d\s+exploration\s+/);
});

test("bug 5: /luuna status and the dashboard home list the preflight warnings", () => {
  const s = snapWith([], ["Stale build: the runtime binary is older than HEAD."]);
  assert.match(dashStatus(s), /Warning\s+Stale build: the runtime binary is older than HEAD\./);
  const home = buildView({ screen: "home" }, { snap: s, details: {} }, PLAIN);
  assert.match(home.body.join("\n"), /Warning\s+Stale build/);
});
