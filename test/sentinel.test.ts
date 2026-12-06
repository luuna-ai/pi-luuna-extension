import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { isIntended, readSentinelLedger, REPEAT_N, classify, createSentinel, defaultLedgerPath, fingerprint, normalise, redact, registerSentinel, truncate } from "../src/sentinel.ts";
import { fakeRuntimeLu } from "./fake-runtime-lu.ts";

function setup(state = {}, extra: Record<string, unknown> = {}) {
  const fake = fakeRuntimeLu(state);
  const ledgerPath = join(mkdtempSync(join(tmpdir(), "sentinel-")), "luuna", "sentinel.jsonl");
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin, env: { ...process.env, LU_BIN: fake.bin } });
  const deps = { client, cwd: fake.dir, project: "demo", localLu: fake.bin, ledgerPath, buildHash: "sha256:feed", extensionVersion: "0.5.0", ...extra };
  return { fake, deps, s: createSentinel(deps as any) };
}

const ticketsOf = (fake: ReturnType<typeof fakeRuntimeLu>) =>
  fake.calls().filter((c) => c[0] === "tickets" && c[1] === "create");

test("classify: real messages route to their owners", () => {
  assert.equal(classify("Approval by policy refused: the plan's project has no approval policy; a person approves it"), "luuna");
  assert.equal(classify("lu memory record is not an allowlisted runtime verb"), "pi-luuna-extension");
  assert.equal(classify("lu repos list is not on the runtime allowlist (docs/runtime-mode.md)", "lu_runtime"), "pi-luuna-extension");
  assert.equal(classify("TypeError: Cannot read properties of undefined (reading 'state')", "lu_runtime"), "pi-luuna-extension");
  assert.equal(classify("npm-test: Blocked (missing dependency: node_modules not installed)"), "project");
  assert.equal(classify("required check npm-test failed"), "project");
  assert.equal(classify("error: connection refused (runtime socket)"), "luuna");
  assert.equal(classify("lu run follow run-1 exited 1: boom", "lu_runtime"), "luuna");
  assert.equal(classify("something odd happened", "bash"), "unknown");
  assert.equal(classify("anything", "x", "luuna"), "luuna");
  assert.equal(classify("anything", "extension"), "pi-luuna-extension");
});

test("normalise and fingerprint ignore ids, numbers, paths and timestamps", () => {
  const a = "run run-7f3a9c21 failed at 2026-12-06T10:00:01.000Z in /Users/x/repo/src/a.ts after 3 tries (550e8400-e29b-41d4-a716-446655440000) sha256:deadbeefcafe";
  const b = "run run-0011aabb failed at 2026-12-07T11:22:33.123Z in /home/y/other/b.ts after 9 tries (123e4567-e89b-12d3-a456-426614174000) sha256:0123456789ab";
  assert.equal(normalise(a), normalise(b));
  assert.equal(fingerprint("luuna", "lu_runtime", a), fingerprint("luuna", "lu_runtime", b));
  assert.notEqual(fingerprint("luuna", "lu_runtime", a), fingerprint("project", "lu_runtime", a));
  assert.notEqual(fingerprint("luuna", "lu_runtime", a), fingerprint("luuna", "bash", a));
  assert.match(fingerprint("luuna", "x", a), /^[0-9a-f]{16}$/);
});

test("redact removes credentials and truncate caps at 4 KB", () => {
  const t = redact("Authorization: Bearer abc.def.ghi\nLUUNA_API_TOKEN=s3cr3tvalue\nuse ghp_abcdefghijklmnopqrstuvwxyz0123 now\nX-Header: Bearer abcdefghijkl\nGITHUB_TOKEN: hunter22");
  for (const secret of ["abc.def.ghi", "s3cr3tvalue", "ghp_abcdefghijklmnopqrstuvwxyz0123", "abcdefghijkl", "hunter22"]) assert.ok(!t.includes(secret), secret);
  assert.match(t, /LUUNA_API_TOKEN=\[redacted\]/);
  const long = truncate("x".repeat(10_000));
  assert.ok(Buffer.byteLength(long) < 4200);
  assert.match(long, /truncated 5904 bytes/);
});

test("defaultLedgerPath follows PI_CODING_AGENT_DIR", () => {
  assert.equal(defaultLedgerPath({ PI_CODING_AGENT_DIR: "/a/agent" }), "/a/agent/luuna/sentinel.jsonl");
  assert.match(defaultLedgerPath({}), /\.pi\/agent\/luuna\/sentinel\.jsonl$/);
});

test("file: routes to luuna with runtime labels and an actionable body", async () => {
  const { fake, s } = setup();
  const r = await s.file({ title: "approve-policy: Approval by policy refused", output: "Approval by policy refused: no policy\nLUUNA_API_TOKEN=abc123secret",
    run: "run-1", command: "lu approve-policy plan-1 --json", source: "lu_runtime" });
  assert.equal(r.action, "filed");
  assert.equal(r.owner, "luuna");
  assert.equal(r.project, "luuna");
  assert.equal(r.ticket, "ticket-fake-1");
  const [call] = ticketsOf(fake);
  assert.equal(call[2], "luuna");
  assert.equal(call[call.indexOf("--label") + 1], "dogfood,runtime");
  const intent = call[call.indexOf("--intent") + 1];
  for (const want of ["run-1", "lu approve-policy plan-1", "sha256:feed", "0.5.0", "Repro:", `fingerprint: ${r.fingerprint}`]) assert.ok(intent.includes(want), want);
  assert.ok(!intent.includes("abc123secret"));
});

test("dedupe across restarts: the ledger makes a second sentinel record an occurrence", async () => {
  const { fake, deps, s } = setup();
  const issue = { title: "npm-test: Blocked (missing dependency jq)", output: "Blocked", source: "lu_runtime", run: "run-1" };
  assert.equal((await s.file(issue)).action, "filed");
  const again = createSentinel(deps as any);
  const r = await again.file({ ...issue, run: "run-2" });
  assert.equal(r.action, "occurrence");
  assert.equal(r.ticket, "ticket-fake-1");
  assert.equal(ticketsOf(fake).length, 1);
  assert.deepEqual(again.ledger().map((x) => x.action), ["filed", "occurrence"]);
});

test("dedupe against an existing open ticket carrying the fingerprint", async () => {
  const { fake, s } = setup();
  const issue = { title: "lu_runtime: TypeError in render", output: "TypeError: x", source: "lu_runtime" };
  const fp = fingerprint("pi-luuna-extension", "lu_runtime", issue.title);
  fake.set({ tickets: [{ id: "ticket-old", project_id: "pi-luuna-extension", title: "t", intent: `...\nfingerprint: ${fp}`, status: "open" }] });
  const r = await s.file(issue);
  assert.equal(r.action, "occurrence");
  assert.equal(r.ticket, "ticket-old");
  assert.equal(ticketsOf(fake).length, 0);
  assert.ok(fake.calls().some((c) => c[0] === "tickets" && c[1] === "list" && c[2] === "pi-luuna-extension"));
});

test("rate cap: above maxPerHour issues are deferred in the ledger", async () => {
  let t = Date.parse("2026-12-06T10:00:00Z");
  const { fake, s } = setup({}, { maxPerHour: 2, now: () => t });
  const results = [];
  for (const n of ["alpha", "beta", "gamma"]) results.push(await s.file({ title: `bash: ${n} broke`, output: n, source: "bash" }));
  assert.deepEqual(results.map((r) => r.action), ["filed", "filed", "deferred"]);
  assert.equal(results[0].owner, "unknown");
  assert.equal(ticketsOf(fake)[0][ticketsOf(fake)[0].indexOf("--label") + 1], "dogfood,triage");
  t += 3_700_000;
  assert.equal((await s.file({ title: "bash: delta broke", output: "d", source: "bash" })).action, "filed");
});

test("local fallback: an unregistered project files into the local store, once", async () => {
  const { fake, s } = setup({ projects: ["demo", "luuna"] });
  const issue = { title: "renderer failed to render the card", output: "failed to render", source: "extension" };
  const r = await s.file(issue);
  assert.equal(r.action, "filed");
  assert.equal(r.where, "local");
  assert.equal(r.ticket, "local-fake-1");
  const call = fake.calls().find((c) => c[1] === "new-issue")!;
  assert.equal(call[call.indexOf("--labels") + 1], "dogfood,pi-extension", "the extension area label");
  // A fresh ledger still finds it through the local search.
  const s3 = createSentinel({ client: createRuntimeClient({ cwd: fake.dir, luBin: fake.bin }), cwd: fake.dir, localLu: fake.bin,
    ledgerPath: join(mkdtempSync(join(tmpdir(), "sentinel-")), "l.jsonl"), project: "demo" });
  const again = await s3.file(issue);
  assert.equal(again.action, "occurrence");
  assert.equal(again.ticket, "local-fake-1");
});

test("registerSentinel: tool_result errors and refusals are filed; successes and runtime noise are not", async () => {
  const { fake, deps } = setup();
  let handler: (e: any) => unknown = () => {};
  const { sentinel, onRuntimeEvent } = registerSentinel({ on: (_n, h) => { handler = h; } }, deps as any);
  handler({ type: "tool_result", toolName: "bash", isError: false, content: [{ type: "text", text: "ok" }], input: {} });
  handler({ type: "tool_result", toolName: "lu_runtime", isError: true, input: { args: ["run", "follow", "r"] },
    content: [{ type: "text", text: "lu run follow r exited 1: stream reset" }] });
  onRuntimeEvent({ runId: "run-1", kind: "validation.passed", payload: {} });
  onRuntimeEvent({ runId: "run-1", kind: "validation.failed", payload: { check: "npm-test" } });
  await sentinel.idle();
  const filed = sentinel.ledger();
  assert.deepEqual(filed.map((r) => [r.owner, r.action]), [["luuna", "filed"], ["project", "filed"]]);
  assert.equal(ticketsOf(fake)[1][2], "demo");
});

const err = (text: string, details: unknown = {}, toolName = "lu_runtime") =>
  ({ type: "tool_result", toolName, isError: true, input: { args: ["x"] }, details, content: [{ type: "text", text }] });

test("intended refusals are never filed", async () => {
  const { fake, s } = setup();
  const ignored = [
    err("lu repos exec is forbidden for the agent: arbitrary commands in registered repositories are not for the agent"),
    err("autonomy level ask: starting runs needs the owner", { refused: "autonomy" }),
    err("lu tickets lst is not on the runtime allowlist. Retry with: lu tickets list", { retry: ["tickets", "list"] }),
    err("Approval by policy refused: the plan's project has no approval policy", { delegated: true }),
    err("The runtime already has four active runs; wait for a run to finish", {}),
    err("Cancelled", { code: 130 }),
    { type: "tool_result", toolName: "bash", isError: false, content: [{ type: "text", text: "ok" }] },
  ];
  for (let i = 0; i < 3; i++) for (const e of ignored) s.observe(e);
  await s.idle();
  assert.deepEqual(s.ledger(), []);
  assert.equal(ticketsOf(fake).length, 0);
  assert.ok(isIntended("x", { refused: "autonomy" }));
  assert.ok(!isIntended("TypeError: boom"));
});

test("a refusal is filed only after it repeats REPEAT_N times; real errors file at once", async () => {
  const { fake, s } = setup();
  const refusal = err("Approval by policy refused: require_passing_baseline failed");
  for (let i = 1; i < REPEAT_N; i++) s.observe(refusal);
  await s.idle();
  assert.equal(ticketsOf(fake).length, 0);
  s.observe(refusal);
  s.observe(err("TypeError: Cannot read properties of undefined", {}, "lu_runtime"));
  await s.idle();
  const l = s.ledger();
  assert.deepEqual(l.map((r) => [r.owner, r.action]), [["luuna", "filed"], ["pi-luuna-extension", "filed"]]);
  assert.match(l[0].title, /repeated 3 times/);
});

test("readSentinelLedger filters by day", async () => {
  const { deps, s } = setup({}, { now: () => Date.parse("2026-12-06T10:00:00Z") });
  await s.file({ title: "bash: boom", output: "boom", source: "bash" });
  assert.equal(readSentinelLedger("2026-12-06", (deps as any).ledgerPath).length, 1);
  assert.equal(readSentinelLedger("2026-12-05", (deps as any).ledgerPath).length, 0);
  assert.deepEqual(readSentinelLedger(undefined, "/nonexistent/x.jsonl"), []);
});

test("tickets search is an allowlisted read-only verb", async () => {
  const { runtimeRule } = await import("../src/runtime-client.ts");
  assert.deepEqual(runtimeRule(["tickets", "search", "fingerprint: abc"]), { readOnly: true });
});
