import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { applyEvent, checklist, newFollowState, registerRuntimeTools } from "../src/runtime-tools.ts";
import { FAKE_FAILED_RUN_ID, FAKE_RUN_ID, FAKE_PLAN_ID, fakeRuntimeLu } from "./fake-runtime-lu.ts";

function setup(opts: { hasUI?: boolean; confirm?: boolean; human?: string; input?: string; policy?: "approved" | "refused" | "error" | "none"; localLu?: string; autonomy?: "full" | "supervised" } = {}) {
  const fake = fakeRuntimeLu({ policy: opts.policy });
  const delegated: { plan: string; note: string }[] = [];
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const tools = new Map<string, any>();
  const pi: any = { registerTool: (t: any) => tools.set(t.name, t) };
  registerRuntimeTools(pi, {
    client: () => client,
    agentName: () => "agent:pi",
    humanName: () => opts.human,
    autonomy: () => opts.autonomy ?? "full",
    localLu: () => opts.localLu,
    onDelegated: (plan, note) => delegated.push({ plan, note }),
  });
  const dialogs: string[] = [];
  const ctx: any = {
    cwd: fake.dir,
    hasUI: opts.hasUI ?? true,
    ui: {
      confirm: async (_t: string, m: string, o: any) => {
        assert.equal(o?.blockedKind, "permission");
        dialogs.push(m);
        return opts.confirm ?? false;
      },
      input: async () => opts.input,
    },
  };
  const call = (name: string, params: any, updates: any[] = [], signal?: AbortSignal) =>
    tools.get(name).execute("id", params, signal, (u: any) => updates.push(u), ctx);
  return { fake, tools, call, dialogs, delegated };
}

test("registers one tool", () => {
  const { tools } = setup();
  assert.deepEqual([...tools.keys()].sort(), ["lu_runtime"]);
});

test("read-only verb returns a short summary with JSON in details", async () => {
  const { call, fake } = setup();
  const r = await call("lu_runtime", { args: ["run", "list"] });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /2 run\(s\), newest first/);
  assert.match(r.content[0].text, new RegExp(FAKE_RUN_ID));
  assert.ok(Array.isArray(r.details.json));
  assert.deepEqual(fake.calls().at(-1), ["run", "list", "--json"]);
});

test("forbidden and unlisted verbs are refused without calling lu", async () => {
  const { call, fake } = setup();
  const f = await call("lu_runtime", { args: ["set-approval-policy", "x"] });
  assert.equal(f.isError, true);
  assert.match(f.content[0].text, /Refused/);
  const u = await call("lu_runtime", { args: ["frobnicate"] });
  assert.equal(u.isError, true);
  const e = await call("lu_runtime", { args: [] });
  assert.equal(e.isError, true);
  assert.equal(fake.calls().length, 0);
});

test("plan approve needs a UI", async () => {
  const { call, fake } = setup({ autonomy: "supervised", hasUI: false });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /needs a person/);
  assert.equal(fake.calls().length, 0);
});

test("plan approve: declined dialog shows hash and budgets and approves nothing", async () => {
  const { call, fake, dialogs } = setup({ autonomy: "supervised", confirm: false, human: "Ana" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, true);
  assert.match(dialogs[0], /sha256:plan0000/);
  assert.match(dialogs[0], /time_seconds=1800/);
  assert.ok(!fake.calls().some((c) => c[1] === "approve"));
});

test("plan approve: confirmed adds hash and approver from the plan, never the model's", async () => {
  const { call, fake } = setup({ autonomy: "supervised", confirm: true, input: "Ana" });
  await call("lu_runtime", {
    args: ["plan", "approve", FAKE_PLAN_ID, "--acknowledge-hash", "sha256:evil", "--approved-by=model", "--hands-off"],
  });
  const approve = fake.calls().find((c) => c[1] === "approve")!;
  assert.ok(approve);
  assert.ok(!approve.includes("sha256:evil"));
  assert.ok(!approve.includes("--approved-by=model"));
  assert.equal(approve[approve.indexOf("--acknowledge-hash") + 1], "sha256:plan0000");
  assert.equal(approve[approve.indexOf("--approved-by") + 1], "Ana");
});

test("approve-policy refusal lists failing rules", async () => {
  const { call } = setup({ policy: "refused" });
  const r = await call("lu_runtime", { args: ["approve-policy", FAKE_PLAN_ID] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /require_passing_baseline: no passing baseline/);
  assert.doesNotMatch(r.content[0].text, /max_cost_usd/);
});

test("scout mentions spend", async () => {
  const { call } = setup();
  const r = await call("lu_runtime", { args: ["scout", "ticket-1"] });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /provider money/);
});

test("lu_runtime run follow streams partial updates and builds a checklist", async () => {
  const { call } = setup();
  const updates: any[] = [];
  const r = await call("lu_runtime", { args: ["run", "follow", FAKE_RUN_ID] }, updates);
  assert.ok(updates.length >= 5);
  assert.match(r.content[0].text, /\[x\] implement/);
  assert.match(r.content[0].text, /\[x\] validate/);
  assert.equal(r.details.ended, true);
});

test("lu_runtime run follow abort stops following only", async () => {
  const { call } = setup();
  const ac = new AbortController();
  ac.abort();
  const r = await call("lu_runtime", { args: ["run", "follow", FAKE_RUN_ID] }, [], ac.signal);
  assert.match(r.content[0].text, /the run continues/);
});

test("checklist marks a stopped run", () => {
  const s = newFollowState("r");
  applyEvent(s, { seq: 1, kind: "run.implementing" });
  applyEvent(s, { seq: 2, kind: "candidate.validation_started" });
  applyEvent(s, { seq: 3, kind: "workflow.hands_off_stopped", payload: { reason: "budget exceeded" } });
  assert.match(checklist(s, true), /stopped: budget exceeded/);
  assert.match(checklist(s, false), /\[x\] implement\n\[!\] validate/);
});

test("plan approve: confirmed approval succeeds against the plan's hash", async () => {
  const { call } = setup({ autonomy: "supervised", confirm: true, human: "Ana" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.equal(r.details.json.approved_by, "Ana");
  assert.equal(r.details.json.hash, "sha256:plan0000");
});

test("full autonomy: plan approve uses the standing policy first, with no dialog", async () => {
  const { call, fake, dialogs } = setup({ hasUI: false });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /approved by the standing policy/);
  assert.equal(dialogs.length, 0);
  assert.ok(!fake.calls().some((c) => c[1] === "approve"));
});

test("full autonomy: policy refuses, configured approver approves by delegation without a dialog", async () => {
  const { call, fake, dialogs } = setup({ hasUI: false, policy: "refused", human: "Owner" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--approved-by", "model"] });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.equal(dialogs.length, 0);
  const approve = fake.calls().find((c) => c[1] === "approve")!;
  assert.equal(approve[approve.indexOf("--acknowledge-hash") + 1], "sha256:plan0000");
  assert.equal(approve[approve.indexOf("--approved-by") + 1], "Owner");
  assert.ok(!approve.includes("model"));
});

test("full autonomy: policy refuses and no approver is set -> refusal with failing rules, no prompt", async () => {
  const { call, fake, dialogs } = setup({ policy: "refused" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /add "approver": "<their name>" to the global Luuna settings/);
  assert.match(r.content[0].text, /require_passing_baseline/);
  assert.doesNotMatch(r.content[0].text, /ask the person/i);
  assert.equal(dialogs.length, 0);
  assert.ok(!fake.calls().some((c) => c[1] === "approve"));
});

test("full autonomy: confirm verbs run directly; forbidden stays forbidden", async () => {
  const { call, fake, dialogs } = setup({ hasUI: false });
  await call("lu_runtime", { args: ["run", "cancel", FAKE_RUN_ID] });
  assert.deepEqual(fake.calls().at(-1), ["run", "cancel", FAKE_RUN_ID, "--json"]);
  assert.equal(dialogs.length, 0);
  const f = await call("lu_runtime", { args: ["set-approval-policy", "x"] });
  assert.equal(f.isError, true);
  assert.match(f.content[0].text, /Refused/);
});

test("full autonomy: approve-policy refusal suggests autonomous next steps", async () => {
  const { call } = setup({ policy: "refused" });
  const r = await call("lu_runtime", { args: ["approve-policy", FAKE_PLAN_ID] });
  assert.match(r.content[0].text, /re-scout narrower/);
  assert.match(r.content[0].text, /approve by delegation/);
  assert.doesNotMatch(r.content[0].text, /a person may/);
});

test("run follow ends with the PR url", async () => {
  const { call } = setup();
  const r = await call("lu_runtime", { args: ["run", "follow", FAKE_RUN_ID] });
  assert.match(r.content[0].text, /https:\/\/github\.com\/o\/r\/pull\/7/);
  assert.equal(r.details.pr, "https://github.com/o/r/pull/7");
});

test("run follow of a failed check shows the check log tail", async () => {
  const { call, fake } = setup();
  fake.set({ publication: { run_id: FAKE_FAILED_RUN_ID, state: "not_published" } } as any);
  const r = await call("lu_runtime", { args: ["run", "follow", FAKE_FAILED_RUN_ID] });
  assert.match(r.content[0].text, /\[!\] validate/);
  assert.match(r.content[0].text, /Failing check npm-test/);
  assert.match(r.content[0].text, /expected 1 got 2/);
  assert.equal(r.isError, true);
});

test("lu_runtime dogfood files a bug ticket with run id and output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dogfood-lu-"));
  const bin = join(dir, "lu");
  writeFileSync(
    bin,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${dir}/args"\necho "$LUUNA_ROOTS_AGENT" > "${dir}/agent"\necho '{"success":true,"id":"x-1"}'\n`,
  );
  chmodSync(bin, 0o755);
  const { call } = setup({ localLu: bin });
  const r = await call("lu_runtime", { dogfood: { title: "stall", run: "run-9", output: "boom\nexact", labels: ["runtime"] } });
  assert.equal(r.isError, undefined);
  assert.match(r.content[0].text, /x-1/);
  const args = readFileSync(join(dir, "args"), "utf8");
  assert.match(args, /new-issue/);
  assert.match(args, /dogfood,runtime/);
  assert.match(args, /Run: run-9/);
  assert.match(args, /boom\nexact/);
  assert.equal(readFileSync(join(dir, "agent"), "utf8").trim(), "agent:pi");
});

// Flag-first forms: a leading global flag must not hide `plan approve` from the approval path.
const FLAG_FIRST = [
  ["--project", "demo", "plan", "approve", FAKE_PLAN_ID, "--hands-off"],
  ["--project=demo", "plan", "approve", FAKE_PLAN_ID],
  ["plan", "--project", "demo", "approve", FAKE_PLAN_ID],
];

for (const args of FLAG_FIRST) {
  test(`supervised: flag-first ${args.join(" ")} goes through the dialog and binds the plan's hash`, async () => {
    const { call, fake, dialogs } = setup({ autonomy: "supervised", confirm: true, input: "Ana" });
    const r = await call("lu_runtime", { args });
    assert.equal(r.isError, undefined, r.content[0].text);
    assert.equal(dialogs.length, 1);
    assert.match(dialogs[0]!, new RegExp(`Plan ${FAKE_PLAN_ID}`));
    const approve = fake.calls().find((c) => c.includes("approve"))!;
    assert.equal(approve[approve.indexOf("--acknowledge-hash") + 1], "sha256:plan0000");
    assert.equal(approve[approve.indexOf("--approved-by") + 1], "Ana");
  });

  test(`supervised: flag-first ${args.join(" ")} declined approves nothing`, async () => {
    const { call, fake } = setup({ autonomy: "supervised", confirm: false });
    const r = await call("lu_runtime", { args });
    assert.equal(r.isError, true);
    assert.ok(!fake.calls().some((c) => c.includes("approve")));
  });

  test(`full: flag-first ${args.join(" ")} tries the standing policy for that plan first`, async () => {
    const { call, fake, dialogs } = setup({ hasUI: false });
    const r = await call("lu_runtime", { args });
    assert.equal(r.isError, undefined, r.content[0].text);
    assert.equal(dialogs.length, 0);
    assert.deepEqual(fake.calls()[0], ["approve-policy", FAKE_PLAN_ID, "--json"]);
    assert.ok(!fake.calls().some((c) => c.includes("approve") && c.includes("plan")));
    assert.match(r.content[0].text, /approved by the standing policy/);
  });

  test(`full: flag-first ${args.join(" ")} delegates with the plan's hash when the policy refuses`, async () => {
    const { call, fake } = setup({ hasUI: false, policy: "refused", human: "Owner" });
    const r = await call("lu_runtime", { args });
    assert.equal(r.isError, undefined, r.content[0].text);
    const approve = fake.calls().find((c) => c.includes("approve") && c.includes("plan"))!;
    assert.equal(approve[approve.indexOf("--acknowledge-hash") + 1], "sha256:plan0000");
    assert.equal(approve[approve.indexOf("--approved-by") + 1], "Owner");
  });
}

test("full autonomy: delegation is marked in the result and reported for the watcher card", async () => {
  const { call, delegated } = setup({ hasUI: false, policy: "refused", human: "Owner" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /approved by delegation \(agent:pi for Owner\)/);
  assert.equal(r.details.delegated, "approved by delegation (agent:pi for Owner)");
  assert.deepEqual(delegated, [{ plan: FAKE_PLAN_ID, note: "approved by delegation (agent:pi for Owner)" }]);
});

test("full autonomy: approve-policy failing without a policy decision does not delegate", async () => {
  const { call, fake, delegated } = setup({ hasUI: false, policy: "error", human: "Owner" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /without a policy decision/);
  assert.match(r.content[0].text, /connection refused/);
  assert.match(r.content[0].text, /Next:/);
  assert.ok(!fake.calls().some((c) => c[0] === "plan" && c[1] === "approve"));
  assert.equal(delegated.length, 0);
});

test("full autonomy: a project with no approval policy is delegated to the configured approver (f11b, 4481)", async () => {
  const { call, fake, delegated } = setup({ hasUI: false, policy: "none", human: "Owner" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, undefined, r.content[0].text);
  const approve = fake.calls().find((c) => c[0] === "plan" && c[1] === "approve")!;
  assert.equal(approve[approve.indexOf("--approved-by") + 1], "Owner");
  assert.equal(approve[approve.indexOf("--acknowledge-hash") + 1], "sha256:plan0000");
  assert.match(r.content[0].text, /approved by delegation \(agent:pi for Owner; the project has no approval policy\)/);
  assert.equal(delegated.length, 1);
});

test("full autonomy: no policy and no approver names the one-time setting and moves on", async () => {
  const { call, fake, delegated } = setup({ hasUI: false, policy: "none" });
  const r = await call("lu_runtime", { args: ["plan", "approve", FAKE_PLAN_ID, "--hands-off"] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /the project has no approval policy/);
  assert.match(r.content[0].text, /One-time setup for the owner: add "approver": "<their name>" to the global Luuna settings \(<agent-dir>\/luuna\.json/);
  assert.match(r.content[0].text, /move on to the next ready ticket/);
  assert.ok(!fake.calls().some((c) => c[0] === "plan" && c[1] === "approve"));
  assert.equal(delegated.length, 0);
});

test("scout --follow is refused with the scouting next step; scout gets a long timeout", async () => {
  const { call, fake } = setup();
  const r = await call("lu_runtime", { args: ["scout", "ticket-1", "--follow"] });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /scouting/);
  assert.equal(fake.calls().length, 0);
  const ok = await call("lu_runtime", { args: ["scout", "ticket-1", "--timeout", "900"] });
  assert.equal(ok.isError, undefined, ok.content[0].text);
});

test("run follow passes the abort signal to its post-end calls", async () => {
  const seen: (AbortSignal | undefined)[] = [];
  const client: any = {
    bin: "/fake/lu",
    problem: undefined,
    health: async () => ({ status: "ok", build_identity: "x" }),
    follow: async (_run: string, on: any) => {
      on({ seq: 1, kind: "validation.failed", payload: { check: "t", artifact: "a.log" } });
      on({ seq: 2, kind: "run.failed", payload: { reason: "r" } });
      return { ended: true, lastSeq: 2 };
    },
    run: async (_args: string[], o: any) => {
      seen.push(o?.signal);
      return { ok: false, code: 1, stdout: "", stderr: "" };
    },
  };
  const { followRun } = await import("../src/runtime-tools.ts");
  const ac = new AbortController();
  await followRun(client, "r1", ac.signal, undefined);
  assert.equal(seen.length, 4, "run show before and after, publication, artifact");
  for (const s of seen) assert.equal(s, ac.signal);
});
