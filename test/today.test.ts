import { test } from "node:test";
import assert from "node:assert/strict";
import { Frame, plainTheme } from "../src/render.ts";
import { approvalHint, todayCard, waitingOn, type TodayData } from "../src/today.ts";
import { aliasOf } from "../src/runtime-usage.ts";
import { resultLines } from "../src/runtime-render.ts";

const UUID36 = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const T = "ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5";

/** The live pass's day: two failed baselines superseded by a later passing one, and one plan waiting. */
function live(over: Partial<TodayData> = {}): TodayData {
  const all = [
    { id: "040fab04-1111-2222-3333-444444444444", kind: "workflow", state: "plan_ready", ticket: T, plan: "plan-ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5", project: "pi-luuna-extension", createdAt: "2026-12-06T17:51:00Z" },
    { id: "00c76809-28c5-4488-ab6b-673d89cc06d5", kind: "baseline", state: "failed", project: "pi-luuna-extension", createdAt: "2026-12-06T18:14:06Z", stopReason: "npm-ci: Failed (exit code 1); npm-test: Blocked (missing dependency)" },
    { id: "7ab93004-c812-4838-ba54-9225fb14ebc4", kind: "baseline", state: "failed", project: "pi-luuna-extension", createdAt: "2026-12-06T18:10:00Z" },
    { id: "cba0ad6f-1111-2222-3333-444444444444", kind: "baseline", state: "completed", project: "pi-luuna-extension", createdAt: "2026-12-06T18:14:30Z" },
    { id: "9f9f9f9f-1111-2222-3333-444444444444", kind: "workflow", state: "stopped", ticket: "ticket-b", project: "pi-luuna-extension", createdAt: "2026-12-06T16:00:00Z", stopReason: "hands-off stopped: review rejected twice" },
  ];
  return {
    at: "2026-12-06T18:30:00Z", level: "run", runtimeOwned: false, streak: 1, maxStreak: 3, spend: 1.23, cap: 20,
    runs: all, all, approvals: [{ kind: "policy", subject: "plan-11111111-aaaa" }, { kind: "delegated", subject: "plan-22222222-bbbb", detail: "approved by delegation (agent:pi for dev)" }],
    refusedPlans: {}, hasPolicy: false, titles: { [T]: "README: how to try a working copy of the extension", "ticket-b": "Repair loop" },
    sentinel: [{ ticket: "ticket-808f516c-0cb7-4d0c-8e4c-004b0bb0c400", project: "pi-luuna-extension", owner: "pi-luuna-extension", title: "Runtime status discovery refused by allowlist", labels: ["dogfood", "pi-extension"], action: "filed" }],
    coach: "coach: 2 suggestions for you · /luuna-coach", queued: [], changes: [],
    ...over,
  };
}

test("T2: waiting on you = the unapproved plan (with why), unsuperseded failures, stopped hands-off; superseded baselines drop out", () => {
  const w = waitingOn(live());
  assert.deepEqual(w.map((x) => x.id), ["040fab04", "9f9f9f9f"]);
  assert.match(w[0]!.what, /README: how to try a working copy/);
  assert.equal(w[0]!.why, "no approval policy and no approver set");
  assert.equal(w[0]!.next, "set one (owner) or approver in luuna.json");
  assert.match(w[1]!.what, /Repair loop · hands-off stopped/);
  assert.match(w[1]!.next, /lu run audit 9f9f9f9f, then repair or re-plan/);
  // A failed baseline that nothing later fixed is waiting.
  const d = live();
  d.all = d.all.filter((r) => r.state !== "completed");
  assert.ok(waitingOn(d).some((x) => x.id === "00c76809"));
  assert.ok(!waitingOn(d).some((x) => x.id === "7ab93004"), "only the latest failure per kind and project");
});

test("T6: a waiting plan's next step depends on the policy and the approver", () => {
  const base = { refusedPlans: {} as Record<string, string> };
  assert.equal(approvalHint("plan-aaaaaaaa-1", { ...base, hasPolicy: false }).next, "set one (owner) or approver in luuna.json");
  assert.match(approvalHint("plan-aaaaaaaa-1", { ...base, hasPolicy: false, approver: "dev" }).next, /lu plan approve aaaaaaaa --hands-off/);
  assert.equal(approvalHint("plan-aaaaaaaa-1", { ...base, hasPolicy: true }).next, "lu approve-policy aaaaaaaa");
  assert.match(approvalHint("plan-x", { refusedPlans: { "plan-x": "paths outside allowed_paths" }, hasPolicy: true }).why, /policy refused: paths outside/);
  // The plan card's footer when the project has no policy.
  const plan = { id: "plan-12345678-1111-2222-3333-444444444444", tasks: [{ paths: ["a"] }], budgets: {} };
  const lines = resultLines({ text: "", details: { args: ["plan", "show", plan.id], json: plan, noPolicy: true }, expanded: false, isPartial: false }, plainTheme);
  assert.equal(lines.at(-1), "  no approval policy · set one (owner) or approver in luuna.json");
});

test("T1/T3: the today card is framed, sectioned, uses titles and short ids, never a full UUID", () => {
  const card = todayCard(live(), plainTheme);
  const out = new Frame(card, plainTheme).render(96);
  for (const l of out) assert.doesNotMatch(l, UUID36, l);
  const text = out.join("\n");
  for (const s of ["Runs (5)", "Pull requests (0)", "Approvals (1 policy · 1 delegated)", "Waiting on you (2)", "Sentinel (1)", "Coach", "Spend", "Autonomy"]) assert.match(text, new RegExp(`├─ ${s.replace(/[()]/g, "\\$&")} ─`));
  assert.match(out[0]!, /^╭─ ◆ luuna today .* ◌ 2 waiting on you ─+╮$/);
  assert.match(text, /◌ 040fab04\s+README: how to try a working copy/);
  assert.match(text, /🐞\s+808f516c\s+pi-luuna-extension\s+dogfood,pi-extension\s+Runtime status discovery/);
  assert.match(text, /\$1\.23 today in this project · \$20\.00 daily cap/);
});

test("T5: status, whoami and info map to real verbs", () => {
  assert.deepEqual(aliasOf(["status"])?.args, ["home"]);
  assert.match(aliasOf(["status"])!.note, /lu health/);
  assert.deepEqual(aliasOf(["whoami"])?.args, ["health"]);
  assert.deepEqual(aliasOf(["info"])?.args, ["health"]);
});

test("0b10ddb5: a retry never lacks a required id: the caller's, else a known recent one, else an explicit 'needs'", async () => {
  const { retryFor, usageProblem, RUNTIME_USAGE } = await import("../src/runtime-usage.ts");
  const { runtimeRule } = await import("../src/runtime-client.ts");
  // The caller's id is kept.
  assert.equal(retryFor(["scoutings", "41965dbf"]), 'retry: {"args":["scouting","41965dbf"]}');
  // No id given: the watcher's most relevant scouting fills it.
  assert.equal(retryFor(["scoutings"], { scouting: "scouting-41965dbf" }), 'retry: {"args":["scouting","scouting-41965dbf"]}');
  // Nothing known: say what is needed and how to find it, never a call that would fail.
  const needs = retryFor(["scoutings"])!;
  assert.match(needs, /^retry needs <scouting-id> \(<scouting-id>: find one with lu run list/);
  assert.ok(!needs.startsWith("retry: "), "not a runnable retry");
  // Every runnable retry the refusal emits names every required argument of its verb.
  const cases: [string[], Record<string, string>][] = [
    [["scoutings"], {}], [["scoutings", "41965dbf"], {}], [["run", "folow"], { run: "r1" }], [["plan", "shwo"], { plan: "p1" }],
    [["tickets", "shows"], { ticket: "t1" }], [["publications"], {}], [["approve-policys"], { plan: "p1" }],
  ];
  for (const [args, known] of cases) {
    const line = usageProblem(args, known)!.split("\n").at(-1)!;
    if (!line.startsWith("retry: ")) {
      assert.match(line, /^retry needs </, line);
      continue;
    }
    const call: string[] = JSON.parse(line.slice(7)).args;
    assert.ok(runtimeRule(call), `allowlisted: ${call.join(" ")}`);
    const usage = Object.entries(RUNTIME_USAGE).find(([k]) => call.join(" ").startsWith(`${k} `) || call.join(" ") === k)?.[1] ?? "";
    const required = usage.split(" ").filter((p) => p.startsWith("<")).length;
    const verbLen = usage.split(" ").filter((p) => !/^[<[]|^\.\.\.$|^--/.test(p)).length;
    assert.ok(call.length - verbLen >= required, `${args.join(" ")} -> ${call.join(" ")} lacks an id (usage ${usage})`);
    assert.ok(!call.some((a) => a.startsWith("<")), `no placeholder in a runnable retry: ${call.join(" ")}`);
  }
});

test("spend: scouting costs count (usage.cost_usd from lu scouting; micros from run candidate)", async () => {
  const { costOf } = await import("../src/autonomy.ts");
  assert.equal(costOf({ usage: { cost_usd: 0.289055, tokens: 285552 } }), 0.289055);
  assert.equal(costOf({ usage: { cost_usd_micros: 1_230_000 } }), 1.23);
  assert.equal(costOf({ id: "x", metadata: { kind: "baseline" } }), 0);
});
