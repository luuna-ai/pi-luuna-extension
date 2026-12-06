/**
 * /luuna in runtime mode: the Runs/Health screens (pure), and the controller with a fake runtime
 * client. Only read-only runtime verbs may run; without a runtime client the dashboard stays local.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DashboardSession, openDashboard, type DashboardDeps, type DashboardRuntime } from "../src/dashboard.ts";
import {
  buildView,
  current,
  type Data,
  handleKey,
  parseHealth,
  parseRuns,
  PLAIN,
  runtimeLabel,
  runtimeRefusal,
  runsLabel,
  type Snapshot,
  startNav,
  statusText,
} from "../src/dashboard-model.ts";

const ROOT = "/repo/demo";
const RUNS = [
  { id: "run-old", status: "succeeded", project_root: ROOT, created_at: "2026-12-01T10:00:00Z", ticket_id: "T-1" },
  { id: "run-new", status: "running", phase: "validate", project_root: ROOT, created_at: "2026-12-06T10:00:00Z", ticket_id: "T-2" },
  { id: "run-other", status: "running", project_root: "/repo/other", created_at: "2026-12-06T11:00:00Z" },
];
const res = (json: unknown, stdout = JSON.stringify(json)) => ({ ok: true, code: 0, json, stdout, stderr: "" });

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    root: ROOT,
    bin: "/bin/lu",
    agent: "agent:pi",
    stores: { tickets: true, memory: true, prompts: true, intent: false },
    ready: { value: [] },
    queue: { value: {} },
    memory: { value: { records: 0, domains: 0 } },
    prompts: { value: [] },
    workflow: { enabled: true, command: "luuna-workflow", diagnostics: [] },
    ...over,
  };
}
const withRuntime = (): Snapshot =>
  snap({ runtime: { health: { value: { status: "ok", build: "abcdef0123456789" } }, runs: parseRuns(res(RUNS), ROOT) } });

test("parseRuns keeps this project's runs, newest first, and marks active ones", () => {
  const runs = parseRuns(res({ runs: RUNS }), ROOT).value!;
  assert.deepEqual(runs.map((r) => r.id), ["run-new", "run-old"]);
  assert.equal(runs[0]!.active, true);
  assert.equal(runs[1]!.active, false);
  assert.ok(parseRuns({ code: 2, stdout: "", stderr: "boom" }, ROOT).error?.includes("boom"));
});

test("parseHealth reads the build hash or the error", () => {
  assert.deepEqual(parseHealth({ status: "ok", build_identity: "abc" }).value, { status: "ok", build: "abc" });
  assert.equal(parseHealth({ error: "connection refused" }).error, "connection refused");
});

test("runtimeRefusal allows only read-only verbs", () => {
  assert.equal(runtimeRefusal(["health", "--json"]), undefined);
  assert.equal(runtimeRefusal(["run", "list", "--json"]), undefined);
  assert.equal(runtimeRefusal(["run", "show", "run-1"]), undefined);
  assert.equal(runtimeRefusal(["run", "events", "run-1"]), undefined);
  for (const bad of [["run", "cancel", "r"], ["run", "implement", "p"], ["plan", "approve", "p"], ["publish", "r"], ["run", "show", "--all"], ["scout", "T"]]) {
    assert.ok(runtimeRefusal(bad), bad.join(" "));
  }
});

test("home shows runtime health, build hash and active runs; u opens runs", () => {
  const s = withRuntime();
  const d: Data = { snap: s, details: {} };
  const home = buildView({ screen: "home" }, d, PLAIN);
  const body = home.body.join("\n");
  assert.match(body, /Runtime\s+ok · build abcdef01/);
  assert.match(body, /Runs\s+1 executing · 0 waiting · 2 in this project/);
  assert.ok(home.rows.some((r) => r.label === "Runs"));
  const step = handleKey(startNav(), home, "u");
  assert.equal(current(step.nav).route.screen, "runs");
  const runs = buildView({ screen: "runs" }, d, PLAIN);
  assert.deepEqual(runs.rows.map((r) => r.label.replace(/^\S+ /, "")), ["run-new", "run-old"]);
  assert.deepEqual(runs.rows[0]!.action, { type: "open-run", id: "run-new" });
  assert.match(statusText(s), /Runtime\s+ok · build abcdef01/);
});

test("without a runtime the home screen is local-only and has no runs key", () => {
  const home = buildView({ screen: "home" }, { snap: snap(), details: {} }, PLAIN);
  assert.ok(!home.rows.some((r) => r.label === "Runs"));
  assert.ok(!home.shortcuts.some((k) => k.key === "u"));
  assert.match(home.body.join("\n"), /local verbs, no runtime/);
  assert.equal(runtimeLabel(snap()), "not used (local mode)");
  assert.equal(runsLabel(snap()), "no runtime");
});

test("an unreachable runtime is a warning on the runs screen, not a failure", () => {
  const s = snap({ runtime: { health: { error: "connection refused" }, runs: { error: "the runtime did not answer" } } });
  const v = buildView({ screen: "runs" }, { snap: s, details: {} }, PLAIN);
  assert.equal(v.rows.length, 0);
  assert.match(v.body.join("\n"), /unavailable: connection refused/);
});

function fakeRuntime(calls: string[][], over: Partial<DashboardRuntime> = {}): DashboardRuntime {
  const events = Array.from({ length: 30 }, (_, i) => `#${i + 1} event-${i + 1}`).join("\n");
  return {
    problem: undefined,
    health: async () => ({ status: "ok", build_identity: "feedbeef00" }),
    run: async (args) => {
      calls.push(args);
      const key = args.join(" ");
      if (key === "run list --json") return res(RUNS);
      if (key === "run show run-new") return { ok: true, code: 0, stdout: "run-new running validate\n", stderr: "" };
      if (key === "run events run-new") return { ok: true, code: 0, stdout: events, stderr: "" };
      return { ok: false, code: 1, stdout: "", stderr: `no fake for ${key}` };
    },
    ...over,
  };
}

function deps(runtime?: DashboardRuntime): DashboardDeps {
  const host: any = {
    bin: () => "/bin/lu",
    problem: () => undefined,
    blocked: () => undefined,
    root: async () => ROOT,
    agentName: () => "agent:pi",
    run: async () => ({ code: 1, stdout: "", stderr: "no local store", timedOut: false }),
    refresh: async () => undefined,
  };
  return { pi: { sendUserMessage: () => undefined }, host, hasStore: () => false, settings: () => ({ settings: { workflow: { enabled: true } as any } }), runtime: runtime && (() => runtime) };
}
const ctx: any = { mode: "rpc", hasUI: true, cwd: ROOT, ui: { notify: () => undefined } };

test("the session reads health and runs, and enter on a run shows run show plus the latest events", async () => {
  const calls: string[][] = [];
  const session = new DashboardSession(deps(fakeRuntime(calls)), ctx, startNav("runs"));
  await session.load();
  assert.equal(session.data.snap.runtime?.health.value?.build, "feedbeef00");
  assert.equal(session.data.snap.runtime?.runs.value?.length, 2);
  assert.equal(await session.act({ type: "open-run", id: "run-new" }), true);
  assert.deepEqual(current(session.nav).route, { screen: "run", id: "run-new" });
  const text = session.data.runDetails!["run-new"]!;
  assert.match(text, /run-new running validate/);
  assert.match(text, /10 earlier events/);
  assert.match(text, /event-30/);
  assert.doesNotMatch(text, /event-10\b/);
  for (const c of calls) assert.equal(runtimeRefusal(c), undefined, c.join(" "));
});

test("a runtime client with a problem leaves the dashboard working", async () => {
  const calls: string[][] = [];
  const session = new DashboardSession(deps(fakeRuntime(calls, { problem: "lu not found" })), ctx, startNav());
  await session.load();
  assert.equal(calls.length, 0);
  assert.match(runtimeLabel(session.data.snap), /unavailable: lu not found/);
});

test("without a runtime client the snapshot has no runtime and print mode stays local", async () => {
  const session = new DashboardSession(deps(), ctx, startNav());
  await session.load();
  assert.equal(session.data.snap.runtime, undefined);
  const written: string[] = [];
  await openDashboard({ ...deps(), write: (t) => written.push(t) }, { mode: "print", hasUI: false, cwd: ROOT } as any);
  assert.match(written.join("\n"), /local verbs, no runtime/);
});
