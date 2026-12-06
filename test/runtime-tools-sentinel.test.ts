import { test } from "node:test";
import assert from "node:assert/strict";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { registerRuntimeTools } from "../src/runtime-tools.ts";
import { isIntended, labelsFor } from "../src/sentinel.ts";
import { fakeRuntimeLu } from "./fake-runtime-lu.ts";

function setup(extra: Record<string, unknown> = {}) {
  const fake = fakeRuntimeLu({});
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const tools = new Map<string, any>();
  const filed: any[] = [];
  const pi: any = { registerTool: (t: any) => tools.set(t.name, t) };
  registerRuntimeTools(pi, {
    client: () => client,
    agentName: () => "agent:pi",
    humanName: () => undefined,
    autonomy: () => "full",
    localLu: () => undefined,
    ...extra,
  } as any);
  const ctx: any = { cwd: fake.dir, hasUI: false, ui: {} };
  const call = (params: any) => tools.get("lu_runtime").execute("id", params, undefined, undefined, ctx);
  return { call, filed, fake };
}

test("dogfood goes through the sentinel: filed, occurrence, deferred and failed each read plainly", async () => {
  const seen: any[] = [];
  let next: any = { action: "filed", owner: "luuna", fingerprint: "abcd", ticket: "ticket-1", project: "luuna", where: "runtime" };
  const { call } = setup({ sentinel: () => ({ file: async (i: any) => (seen.push(i), next) }) });
  let r = await call({ dogfood: { title: "Runtime stalls", run: "run-1", output: "boom", owner: "luuna", labels: ["x"] } });
  assert.deepEqual(seen[0], { title: "Runtime stalls", output: "boom", run: "run-1", source: "lu_runtime", ownerHint: "luuna", labels: ["x"] });
  assert.match(r.content[0].text, /^Filed dogfood ticket ticket-1: Runtime stalls \(owner luuna, in luuna\)/);
  assert.equal(r.details.id, "ticket-1");
  next = { action: "occurrence", owner: "luuna", fingerprint: "abcd", ticket: "ticket-1" };
  r = await call({ dogfood: { title: "Runtime stalls", output: "boom" } });
  assert.match(r.content[0].text, /Already filed as ticket-1/);
  assert.equal(r.isError, undefined);
  next = { action: "deferred", owner: "luuna", fingerprint: "abcd" };
  r = await call({ dogfood: { title: "Runtime stalls", output: "boom" } });
  assert.match(r.content[0].text, /hourly cap/);
  next = { action: "failed", owner: "luuna", fingerprint: "abcd", error: "nope" };
  r = await call({ dogfood: { title: "Runtime stalls", output: "boom" } });
  assert.equal(r.isError, true);
});

test("refusals carry structured details the sentinel reads as intended", async () => {
  const { call } = setup({ gate: async () => ({ refuse: true, reason: "kill switch on" }) });
  const unknown = await call({ args: ["scoutings", "41965dbf"] });
  assert.equal(unknown.details.refused, "usage");
  assert.deepEqual(unknown.details.retry, { args: ["scouting", "41965dbf"] });
  const forbidden = await call({ args: ["set-approval-policy", "p"] });
  assert.equal(forbidden.details.refused, "forbidden");
  const gated = await call({ args: ["scout", "ticket-1"] });
  assert.equal(gated.details.refused, "autonomy");
  for (const r of [unknown, forbidden, gated]) assert.ok(isIntended(r.content[0].text, r.details), JSON.stringify(r.details));
});

test("runtime events: needs-human is never ticketed; the same stop reason across runs files once", async () => {
  const { createSentinel } = await import("../src/sentinel.ts");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const filed: string[][] = [];
  const client: any = { run: async (a: string[]) => (a[1] === "create" ? (filed.push(a), { ok: true, json: { id: `t${filed.length}` } }) : { ok: true, json: [] }) };
  const s = createSentinel({ client, cwd: "/tmp", project: "p", ledgerPath: join(mkdtempSync(join(tmpdir(), "sent-")), "l.jsonl") });
  s.observe({ type: "runtime", runId: "workflow-aaaaaaaa-1111-2222-3333-444444444444", kind: "run.needs_human", payload: { state: "plan_ready", labels: ["needs-human"] } });
  const reason = "npm-test: Blocked (missing dependency jq)";
  s.observe({ type: "runtime", runId: "workflow-bbbbbbbb-1111-2222-3333-444444444444", kind: "run.failed", payload: { reason } });
  s.observe({ type: "runtime", runId: "workflow-cccccccc-1111-2222-3333-444444444444", kind: "run.failed", payload: { reason } });
  await s.idle();
  assert.equal(filed.length, 1);
  assert.deepEqual(s.ledger().map((r) => r.action), ["filed", "occurrence"]);
  assert.ok(isIntended("", { kind: "run.needs_human" }));
  assert.ok(isIntended("", { labels: ["needs-human"] }));
});

test("labels: dogfood plus the area", () => {
  assert.deepEqual(labelsFor("luuna", "lu run follow exited 1"), ["dogfood", "runtime"]);
  assert.deepEqual(labelsFor("luuna", "lu tickets list refused the project"), ["dogfood", "missions"]);
  assert.deepEqual(labelsFor("luuna", "the TUI froze on the runs panel"), ["dogfood", "tui"]);
  assert.deepEqual(labelsFor("pi-luuna-extension", "TypeError"), ["dogfood", "pi-extension"]);
  assert.deepEqual(labelsFor("project", "npm-test failed"), ["dogfood", "triage"]);
  assert.deepEqual(labelsFor("unknown", "?"), ["dogfood", "triage"]);
});
