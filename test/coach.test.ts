import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  askCoach, buildDigest, coachSettings, day, mayRunAutomatically, parseCoachReply, readState, redact, registerCoach,
  type CoachModelCall, type FiledGap,
} from "../src/coach.ts";

const T0 = Date.parse("2026-12-06T10:00:00Z");
const msg = (message: object) => ({ type: "message", id: Math.random().toString(36), message });
const user = (text: string, at: number) => msg({ role: "user", content: text, timestamp: at });
const call = (id: string, name: string, args: object, at: number, cost = 0) =>
  msg({ role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }], stopReason: "toolUse", usage: { cost: { total: cost } }, timestamp: at });
const result = (id: string, name: string, text: string, at: number, isError = false) =>
  msg({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError, timestamp: at });

const branch = [
  user("please run the tests for the coach module and fix failures", T0),
  call("c1", "bash", { command: "npm test" }, T0 + 1000, 0.02),
  result("c1", "bash", "x".repeat(1000), T0 + 5000),
  call("c2", "lu_run", { verb: "approve" }, T0 + 6000, 0.01),
  result("c2", "lu_run", "approval refused by policy", T0 + 7000, true),
  msg({ role: "assistant", content: [{ type: "text", text: "done" }], stopReason: "stop", usage: { cost: { total: 0.03 } }, timestamp: T0 + 200_000 }),
  user("please run the tests for the coach module and fix the failures", T0 + 500_000),
  user("my key is sk-ant-abcdefghijklmnop1234 and API_TOKEN=supersecretvalue", T0 + 501_000),
];

const GOOD = JSON.stringify({
  owner: [{ observation: "You repeated the test request.", suggestion: "Put it in the ticket." }],
  gaps: [
    { gap: "Policy refusal unclear", owner: "luuna", suggestion: "Say which rule", evidence: "approval refused by policy" },
    { gap: "No test card", owner: "pi-luuna-extension", suggestion: "Add one", evidence: "npm test" },
  ],
  wins: ["Tests ran"],
});

test("digest: owner messages, tool outcomes, refusals, waits, repeats, cost, clipping, redaction", () => {
  const d = buildDigest(branch);
  assert.equal(d.userMessages, 3);
  assert.equal(d.toolCalls, 2);
  assert.equal(d.errors, 1);
  assert.ok(Math.abs(d.costUsd - 0.06) < 1e-9);
  assert.match(d.text, /OWNER: please run the tests/);
  assert.match(d.text, /tool bash .*npm test.* -> ok 4s/);
  assert.match(d.text, /REFUSED.*approval refused by policy/);
  assert.match(d.text, /owner waited/);
  assert.match(d.text, /REPEATS owner message #1/);
  assert.ok(!d.text.includes("x".repeat(201)), "tool output clipped to 200");
  assert.ok(!d.text.includes("sk-ant-abcdefghijklmnop1234"));
  assert.ok(!d.text.includes("supersecretvalue"));
  assert.match(d.text, /\[REDACTED\]/);
});

test("redact: common credential shapes", () => {
  for (const s of ["ghp_ABCDEFGHIJKLMNOPQRSTUVWX12", "AKIAABCDEFGHIJKLMNOP", "Bearer abc.def.ghijklmnop", "password: hunter22", '"apiKey":"zzzzzzzz"']) {
    assert.match(redact(`x ${s} y`), /\[REDACTED\]/, s);
  }
  assert.equal(redact("https://bob:pw123@host/x"), "https://bob:[REDACTED]@host/x");
  assert.equal(redact("plain words only"), "plain words only");
});

test("strict JSON: accepts the contract, rejects extras, bad owner, wrong types", () => {
  assert.equal(parseCoachReply(GOOD).gaps.length, 2);
  assert.equal(parseCoachReply("```json\n" + GOOD + "\n```").wins[0], "Tests ran");
  assert.throws(() => parseCoachReply("nope"), /not valid JSON/);
  assert.throws(() => parseCoachReply(JSON.stringify({ owner: [], gaps: [], wins: [], extra: 1 })), /exactly the keys/);
  assert.throws(() => parseCoachReply(JSON.stringify({ owner: [], gaps: [{ gap: "a", owner: "me", suggestion: "b", evidence: "c" }], wins: [] })), /owner must be one of/);
  assert.throws(() => parseCoachReply(JSON.stringify({ owner: [], gaps: [], wins: [3] })), /wins\[0\]/);
});

test("askCoach retries once with the reason, then gives up", async () => {
  const seen: string[] = [];
  const flaky: CoachModelCall = async (_s, u) => (seen.push(u), seen.length === 1 ? "not json" : GOOD);
  assert.equal((await askCoach(flaky, "sys", "digest", AbortSignal.timeout(1000))).owner.length, 1);
  assert.equal(seen.length, 2);
  assert.match(seen[1], /rejected: reply is not valid JSON/);
  let n = 0;
  await assert.rejects(askCoach(async () => (n++, "bad"), "sys", "d", AbortSignal.timeout(1000)));
  assert.equal(n, 2);
});

test("pacing: once per session and once per day per project", () => {
  const now = new Date(T0);
  assert.equal(mayRunAutomatically({ lastRun: {} }, "/p", now, false), true);
  assert.equal(mayRunAutomatically({ lastRun: {} }, "/p", now, true), false);
  assert.equal(mayRunAutomatically({ lastRun: { "/p": day(now) } }, "/p", now, false), false);
  assert.equal(mayRunAutomatically({ lastRun: { "/p": day(now) } }, "/q", now, false), true);
  assert.equal(mayRunAutomatically({ lastRun: { "/p": "2026-12-05" } }, "/p", now, false), true);
});

test("settings: global default on, project may only turn it off", () => {
  const base = mkdtempSync(join(tmpdir(), "coach-set-"));
  const agent = join(base, "agent"), cwd = join(base, "repo");
  mkdirSync(agent); mkdirSync(join(cwd, ".pi"), { recursive: true });
  const ctx = { cwd, isProjectTrusted: () => true };
  assert.equal(coachSettings(agent, ctx).enabled, true);
  writeFileSync(join(cwd, ".pi", "luuna.json"), JSON.stringify({ coach: { enabled: false } }));
  assert.equal(coachSettings(agent, ctx).enabled, false);
  assert.equal(coachSettings(agent, { cwd, isProjectTrusted: () => false }).enabled, true);
  writeFileSync(join(agent, "luuna.json"), JSON.stringify({ coach: { enabled: false } }));
  writeFileSync(join(cwd, ".pi", "luuna.json"), JSON.stringify({ coach: { enabled: true } }));
  assert.equal(coachSettings(agent, ctx).enabled, false);
});

function harness(complete: CoachModelCall, fileGap: (g: FiledGap) => Promise<void>) {
  const base = mkdtempSync(join(tmpdir(), "coach-run-"));
  const agentDir = join(base, "agent"), cwd = join(base, "repo");
  mkdirSync(cwd, { recursive: true });
  const handlers: Record<string, (e: unknown, c: unknown) => Promise<void>> = {};
  const commands: Record<string, { handler: (a: string, c: unknown) => Promise<void> }> = {};
  const pi = { on: (n: string, h: never) => (handlers[n] = h), registerCommand: (n: string, o: never) => (commands[n] = o) };
  const notes: string[] = [];
  const ctx = {
    cwd, isProjectTrusted: () => true,
    sessionManager: { getBranch: () => branch, getSessionId: () => "s1" },
    ui: { notify: (t: string) => notes.push(t) },
  };
  registerCoach(pi as never, { agentDir, fileGap, complete, now: () => new Date(T0) });
  return { agentDir, cwd, handlers, commands, notes, ctx };
}

test("shutdown run: private file, gap routing with label, state, next-start card, pacing", async () => {
  const filed: FiledGap[] = [];
  let calls = 0;
  const h = harness(async () => (calls++, GOOD), async (g) => { filed.push(g); });
  await h.handlers.session_shutdown({}, h.ctx);
  assert.equal(calls, 1);
  assert.deepEqual(filed.map((g) => [g.owner, g.label, g.project]), [["luuna", "coach", h.cwd], ["pi-luuna-extension", "coach", h.cwd]]);
  const file = join(h.agentDir, "luuna", "coach", `${day(new Date(T0))}.md`);
  const md = readFileSync(file, "utf8");
  assert.match(md, /You repeated the test request/);
  assert.match(md, /Tests ran/);
  assert.ok(!existsSync(join(h.cwd, "luuna")), "nothing written into the repository");
  assert.equal(readState(h.agentDir).unseen, true);

  // Same day, same project: no second automatic run, even in a new session.
  await h.handlers.session_start({}, h.ctx);
  assert.equal(h.notes[0], "coach: 1 suggestion for you, 2 gaps filed, 1 win · /luuna-coach");
  await h.handlers.session_shutdown({}, h.ctx);
  assert.equal(calls, 1);
  // The card is shown once.
  await h.handlers.session_start({}, h.ctx);
  assert.equal(h.notes.length, 1);

  // /luuna-coach expands the latest; /luuna-coach run bypasses the daily limit.
  await h.commands["luuna-coach"].handler("", h.ctx);
  assert.match(h.notes.at(-1)!, /for you[\s\S]*Put it in the ticket[\s\S]*gaps filed/);
  await h.commands["luuna-coach"].handler("run", h.ctx);
  assert.equal(calls, 2);
  assert.equal(readFileSync(file, "utf8").match(/^## /gm)?.length, 2, "appended per session");
});

test("a failing fileGap is counted, not thrown; a disabled coach does nothing", async () => {
  const h = harness(async () => GOOD, async () => { throw new Error("no sentinel"); });
  await h.handlers.session_shutdown({}, h.ctx);
  assert.equal(readState(h.agentDir).latest?.failedToFile, 2);
  const off = harness(async () => { throw new Error("must not call"); }, async () => {});
  mkdirSync(off.agentDir, { recursive: true });
  writeFileSync(join(off.agentDir, "luuna.json"), JSON.stringify({ coach: { enabled: false } }));
  await off.handlers.session_shutdown({}, off.ctx);
  assert.equal(readState(off.agentDir).latest, undefined);
});
