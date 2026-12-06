/** Run watcher: polling, widget/status, settle cards, wakeAgent, queue, stop/start idempotency. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRunWatcher, parseRuns, RUN_ENTRY_TYPE, statusText, WATCH_KEY } from "../src/runtime-watch.ts";

function fakeClient(state: { runs: any[]; pr?: string }) {
  const calls: string[][] = [];
  const client: any = {
    bin: "/fake/lu",
    problem: undefined,
    health: async () => ({ status: "ok", build_identity: "abcdef1234567" }),
    run: async (args: string[]) => {
      calls.push(args);
      if (args[0] === "run" && args[1] === "list") return { ok: true, code: 0, json: { runs: state.runs }, stdout: "", stderr: "" };
      if (args[0] === "publication") return { ok: true, code: 0, json: { pr_url: state.pr }, stdout: "", stderr: "" };
      return { ok: false, code: 1, stdout: "", stderr: "unexpected" };
    },
    follow: async () => ({ ended: true, lastSeq: 0 }),
  };
  return { client, calls };
}

function fakePi() {
  const entries: any[] = [];
  const messages: any[] = [];
  const pi: any = { appendEntry: (t: string, d: any) => entries.push({ t, d }), sendMessage: (m: any, o: any) => messages.push({ m, o }) };
  const ui = { widgets: new Map<string, any>(), status: new Map<string, any>(), notes: [] as any[] };
  const ctx: any = {
    hasUI: true,
    ui: {
      setWidget: (k: string, v: any) => ui.widgets.set(k, v),
      setStatus: (k: string, v: any) => ui.status.set(k, v),
      notify: (t: string, l: string) => ui.notes.push({ t, l }),
    },
  };
  return { pi, ctx, entries, messages, ui };
}

const settings = (wakeAgent = false) => () => ({ intervalMs: 600_000, wakeAgent });

test("parseRuns tolerates shapes", () => {
  assert.equal(parseRuns([{ run_id: "r1", status: "running" }])[0]!.kind, "run");
  assert.deepEqual(parseRuns({ nope: 1 }), []);
  assert.equal(statusText(parseRuns([{ id: "a", state: "validating" }, { id: "b", state: "validating" }])), "2 executing (validating) · 0 waiting");
});

test("no polling before start; shows active runs; settles a published run with its PR", async () => {
  const s = {
    runs: [
      { id: "run_0123456789abcdef", kind: "implement", state: "validating", project: "p" },
      { id: "other", kind: "scout", state: "running", project: "q" },
    ],
    pr: "https://x/pr/1",
  };
  const { client, calls } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => "p", settings: settings() });
  const f = fakePi();
  assert.equal(calls.length, 0, "no polling before start");
  w.start(f.pi, f.ctx);
  await w.poll();
  assert.equal(w.active().length, 1);
  assert.equal(f.ui.status.get(WATCH_KEY), undefined, "the host footer is the only status line");
  assert.equal(statusText(w.active()), "1 executing (validating) · 0 waiting");
  assert.match(f.ui.widgets.get(WATCH_KEY)[0], /◆ luuna · ◐ 1 executing/);
  assert.match(f.ui.widgets.get(WATCH_KEY)[1], /run_0123.*implement.*validating/);
  s.runs[0]!.state = "published";
  await w.poll();
  assert.equal(f.entries.length, 1);
  assert.equal(f.entries[0].t, RUN_ENTRY_TYPE);
  assert.equal(f.entries[0].d.prUrl, "https://x/pr/1");
  assert.equal(f.ui.notes.at(-1).l, "info");
  assert.equal(f.messages.length, 0, "wakeAgent off");
  assert.equal(f.ui.widgets.get(WATCH_KEY), undefined);
  w.stop();
  w.stop();
});

test("wakeAgent sends a follow-up; failures notify as error", async () => {
  const s = { runs: [{ id: "r1", kind: "implement", state: "repairing" }] };
  const { client } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => "p", settings: settings(true) });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  s.runs[0]!.state = "failed";
  await w.poll();
  assert.equal(f.ui.notes.at(-1).l, "error");
  assert.equal(f.messages.length, 1);
  assert.deepEqual(f.messages[0].o, { deliverAs: "followUp", triggerTurn: true });
  w.stop();
});

test("stop then start re-seeds and does not report old runs", async () => {
  const s = { runs: [{ id: "r1", kind: "k", state: "running" }] as any[] };
  const { client } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => undefined, settings: settings() });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  w.stop();
  s.runs = [];
  w.start(f.pi, f.ctx);
  await w.poll();
  assert.equal(f.entries.length, 0);
  w.stop();
});

test("enqueue waits while four runs are active", async () => {
  const s = { runs: [1, 2, 3, 4].map((i) => ({ id: `r${i}`, kind: "k", state: "running" })) };
  const { client } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => undefined, settings: settings() });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  let ran = false;
  const p = w.enqueue(async () => {
    ran = true;
    return 7;
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(ran, false);
  s.runs[0]!.state = "succeeded";
  await w.poll();
  assert.equal(await p, 7);
  w.stop();
});

test("stop() rejects enqueue callers still waiting for a slot", async () => {
  const s = { runs: [1, 2, 3, 4].map((i) => ({ id: `r${i}`, kind: "k", state: "running" })) };
  const { client } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => undefined, settings: settings() });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  let ran = false;
  const p = w.enqueue(async () => {
    ran = true;
  });
  await new Promise((r) => setImmediate(r));
  w.stop();
  await assert.rejects(p, /watcher stopped/);
  assert.equal(ran, false);
});

test("a delegated plan's run card says so, and the wake message names lu_runtime dogfood", async () => {
  const s = { runs: [{ id: "r1", kind: "workflow", state: "running", metadata: { plan_id: "p1" } }] };
  const { client } = fakeClient(s);
  const w = createRunWatcher({ client: () => client, project: () => undefined, settings: settings(true) });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  w.noteDelegation("p1", "approved by delegation (agent:pi for Owner)");
  s.runs[0]!.state = "failed";
  await w.poll();
  assert.equal(f.entries[0].d.delegation, "approved by delegation (agent:pi for Owner)");
  const msg = f.messages[0].m.content as string;
  assert.match(msg, /approved by delegation/);
  assert.match(msg, /lu_runtime \{dogfood:/);
  assert.doesNotMatch(msg, /lu_dogfood/);
  w.stop();
});

test("onEvent: state changes, needs-human and terminal events reach the sentinel; only problems are filed", async () => {
  const { createSentinel } = await import("../src/sentinel.ts");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const s = {
    runs: [
      { id: "w1", kind: "workflow", state: "implementing", project: "p" },
      { id: "w2", kind: "workflow", state: "validating", project: "p" },
      { id: "w3", kind: "workflow", state: "running", project: "p" },
    ] as any[],
  };
  const { client } = fakeClient(s);
  const events: any[] = [];
  const filed: string[][] = [];
  const sentinelClient: any = {
    run: async (args: string[]) => (args[1] === "create" ? (filed.push(args), { ok: true, json: { id: `t${filed.length}` } }) : { ok: true, json: [] }),
  };
  const sentinel = createSentinel({ client: sentinelClient, cwd: "/tmp", project: "p", ledgerPath: join(mkdtempSync(join(tmpdir(), "sent-")), "l.jsonl") });
  const w = createRunWatcher({
    client: () => client,
    project: () => "p",
    settings: settings(),
    onEvent: (ev) => {
      events.push(ev);
      sentinel.observe({ type: "runtime", ...ev });
    },
  });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  assert.equal(events.length, 0, "the first poll only seeds");
  s.runs[0] = { ...s.runs[0], state: "validating" };
  s.runs[1] = { ...s.runs[1], state: "awaiting_approval" };
  await w.poll();
  assert.deepEqual(events.map((e) => [e.runId, e.kind]), [["w1", "run.state_changed"], ["w2", "run.state_changed"], ["w2", "run.needs_human"]]);
  assert.equal(events[0].payload.from, "implementing");
  assert.deepEqual(events[2].payload.labels, ["needs-human"]);
  s.runs = [
    { ...s.runs[0], state: "completed" },
    { ...s.runs[1], state: "failed", stop_reason: "npm-test: Blocked (missing dependency jq)" },
    { ...s.runs[2], state: "rejected", stop_reason: "hands-off stopped: review rejected twice" },
  ];
  await w.poll();
  assert.deepEqual(events.slice(3).map((e) => [e.runId, e.kind]), [["w1", "run.completed"], ["w2", "run.failed"], ["w3", "workflow.hands_off_stopped"]]);
  assert.equal(events.find((e) => e.kind === "run.failed").payload.reason, "npm-test: Blocked (missing dependency jq)");
  await sentinel.idle();
  // run.failed and hands_off_stopped are problems; needs-human is a decision (notified, never ticketed),
  // and state changes and completed runs are not problems.
  assert.equal(filed.length, 2, JSON.stringify(filed.map((a) => a[a.indexOf("--title") + 1])));
  w.stop();
});

test("a reviewed run with an open PR is published, not waiting; a rebuilt runtime is announced once", async () => {
  const { clearPublicationCache } = await import("../src/publication.ts");
  clearPublicationCache();
  let build = "sha256:a164f59f0000";
  const pubCalls: string[] = [];
  const runs: any[] = [
    { id: "workflow-c80c055a", kind: "workflow", state: "reviewed", project: "p" },
    { id: "workflow-11111111", kind: "workflow", state: "reviewed", project: "p" },
  ];
  const client: any = {
    bin: "/fake/lu", problem: undefined,
    health: async () => ({ status: "ok", build_identity: build }),
    run: async (args: string[]) => {
      if (args[0] === "run" && args[1] === "list") return { ok: true, code: 0, json: { runs }, stdout: "", stderr: "" };
      if (args[0] === "publication") {
        pubCalls.push(args[1]!);
        return args[1] === "workflow-c80c055a"
          ? { ok: true, code: 0, json: { publication_state: "pr_open", repositories: { r: { pull_request: { url: "https://github.com/luuna-ai/pi-luuna-extension/pull/5" } } } }, stdout: "", stderr: "" }
          : { ok: true, code: 0, json: { publication_state: "not_started" }, stdout: "", stderr: "" };
      }
      return { ok: false, code: 1, stdout: "", stderr: "" };
    },
  };
  const changes: number[] = [];
  const w = createRunWatcher({ client: () => client, project: () => "p", settings: settings(), onChange: () => changes.push(1) });
  const f = fakePi();
  w.start(f.pi, f.ctx);
  await w.poll();
  assert.deepEqual(w.active().map((r) => r.id), ["workflow-11111111"], "the PR-open run is not active");
  const lines: string[] = f.ui.widgets.get(WATCH_KEY);
  assert.ok(!lines.some((l) => l.includes("c80c055a")), lines.join("\n"));
  assert.equal(w.health().build, "sha256:a164f59f0000");
  // The cache: a found PR is never asked again; a miss waits for its TTL.
  // (start() and the first poll() may both ask once; after that the answers are cached.)
  const asked = (id: string) => pubCalls.filter((x) => x === id).length;
  const [hit, miss] = [asked("workflow-c80c055a"), asked("workflow-11111111")];
  await w.poll();
  assert.equal(asked("workflow-c80c055a"), hit, "a found PR is cached for good");
  assert.equal(asked("workflow-11111111"), miss, "a miss is not asked again within its TTL");
  // Rebuilt and restarted: the next health poll (every 6th poll) sees the new build and says so once.
  build = "sha256:9998e0190000";
  for (let i = 0; i < 6; i++) await w.poll();
  assert.equal(w.health().build, "sha256:9998e0190000");
  const restarts = f.ui.notes.filter((n: any) => /runtime restarted \(new build\): a164f59f → 9998e019/.test(n.t));
  assert.equal(restarts.length, 1);
  assert.ok(changes.length > 0, "the footer is redrawn");
  w.stop();
});

test("publicationOf: the real shape", async () => {
  const { publicationOf } = await import("../src/publication.ts");
  assert.deepEqual(publicationOf({ publication_state: "pr_open", repositories: { r: { pull_request: { url: "https://github.com/o/r/pull/5" } } } }), { state: "pr_open", prUrl: "https://github.com/o/r/pull/5" });
  assert.equal(publicationOf({ publication_state: "not_started", repositories: {} }), undefined);
});
