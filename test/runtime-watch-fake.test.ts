/** Watcher, /luuna-runs and /luuna-ship against test/fake-runtime-lu.ts (real JSON shapes). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { createRunWatcher, parseRuns, registerRunsCommand, runsListing } from "../src/runtime-watch.ts";
import { registerShipCommand } from "../src/runtime-workflow.ts";
import { FAKE_RUNS, fakeRuntimeLu } from "./fake-runtime-lu.ts";

const NOW = Date.parse("2026-12-06T10:05:00Z");

test("parseRuns reads the real run list shape", () => {
  const runs = parseRuns(FAKE_RUNS);
  assert.equal(runs[0]!.kind, "workflow");
  assert.equal(runs[0]!.ticket, "ticket-1");
  assert.equal(runs[0]!.project, "demo");
  assert.equal(runs[1]!.kind, "baseline");
  const text = runsListing(runs, NOW);
  assert.match(text, /^◆ luuna runs · ◐ 1 executing · ◌ 0 waiting · 2 total/);
  assert.match(text.split("\n")[1]!, /^  ◐\s+run-fake\s+workflow\s+ticket ticket-1\s+running\s+5m/);
});

function host(client: any): any {
  return { runtime: () => client };
}

test("/luuna-runs lists runs from the fake lu", async () => {
  const fake = fakeRuntimeLu();
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  let handler: any;
  const pi: any = { registerCommand: (_n: string, o: any) => (handler = o.handler) };
  registerRunsCommand(pi, host(client), { now: () => NOW });
  const notes: any[] = [];
  await handler("", { hasUI: true, ui: { notify: (t: string, l: string) => notes.push({ t, l }) } });
  assert.equal(notes[0].l, "info");
  assert.match(notes[0].t, /◐\s+run-fake /);
});

test("watcher settles a fake run and warns when a run needs a person", async () => {
  const fake = fakeRuntimeLu();
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const w = createRunWatcher({ client: () => client, project: () => "demo", settings: () => ({ intervalMs: 600_000, wakeAgent: false }) });
  const entries: any[] = [];
  const notes: any[] = [];
  const pi: any = { appendEntry: (t: string, d: any) => entries.push({ t, d }), sendMessage: () => assert.fail("wakeAgent is off") };
  const ctx: any = { hasUI: true, ui: { setWidget() {}, setStatus() {}, notify: (t: string, l: string) => notes.push({ t, l }) } };
  w.start(pi, ctx);
  await w.poll();
  assert.equal(w.active().length, 1);
  fake.set({ runs: [{ ...FAKE_RUNS[0], state: "awaiting_approval" }] });
  await w.poll();
  assert.equal(notes.at(-1).l, "warning");
  assert.match(notes.at(-1).t, /needs you: needs approval/);
  fake.set({ runs: [{ ...FAKE_RUNS[0], state: "cancelled" }] });
  await w.poll();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].d.state, "cancelled");
  assert.equal(notes.at(-1).l, "warning");
  w.stop();
});

test("stale ctx (throws after reload) stops the watcher instead of crashing", async () => {
  const fake = fakeRuntimeLu();
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const w = createRunWatcher({ client: () => client, project: () => undefined, settings: () => ({ intervalMs: 600_000, wakeAgent: false }) });
  const stale = () => {
    throw new Error("stale ctx");
  };
  const ctx: any = { hasUI: true, ui: { setWidget: stale, setStatus: stale, notify: stale } };
  w.start({} as any, ctx);
  await w.poll();
  assert.equal(w.active().length, 0, "stopped and cleared");
});

test("/luuna-ship preflight uses the fake baselines and health", async () => {
  const fake = fakeRuntimeLu();
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  let handler: any;
  const sent: string[] = [];
  const pi: any = { registerCommand: (_n: string, o: any) => (handler = o.handler), sendUserMessage: (t: string) => sent.push(t) };
  registerShipCommand(pi, { client: () => client, project: () => "demo", now: () => NOW });
  const notes: any[] = [];
  await handler("demo-12", { hasUI: true, model: {}, isIdle: () => true, ui: { notify: (t: string, l: string) => notes.push({ t, l }) } });
  assert.equal(sent.length, 1, JSON.stringify(notes));
  assert.match(sent[0]!, /Latest baseline: passed at abc123/);
  assert.match(sent[0]!, /lu_runtime run follow/);
  assert.ok(fake.calls().some((c) => c[0] === "baselines" && c[1] === "demo"));
});
