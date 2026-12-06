import assert from "node:assert/strict";
import { test } from "node:test";
import { createRuntimeClient, parseFollowLine, runtimeRule, type RunEvent } from "../src/runtime-client.ts";
import { FAKE_FAILED_RUN_ID, FAKE_HEALTH, FAKE_PLAN, FAKE_RUN_ID, fakeRuntimeLu } from "./fake-runtime-lu.ts";

test("runtimeRule: allowlist, multi-word verbs, flags, forbidden and human verbs", () => {
  assert.deepEqual(runtimeRule(["health", "--json"]), { readOnly: true });
  assert.equal(runtimeRule(["run", "follow", "r1", "--after", "3"])?.readOnly, true);
  assert.equal(runtimeRule(["--project", "luuna", "run", "list"])?.readOnly, true);
  assert.equal(runtimeRule(["plan", "approve", "p"])?.human, "confirm");
  assert.equal(runtimeRule(["tickets", "adopt", "all"])?.readOnly, false);
  assert.equal(runtimeRule(["tickets", "close-ticket", "t"])?.human, "confirm");
  assert.equal(runtimeRule(["scout", "t"])?.costs, true);
  assert.equal(runtimeRule(["run", "implement", "p"])?.costs, true);
  assert.equal(runtimeRule(["publish", "r"])?.human, "confirm");
  for (const f of [["set-approval-policy"], ["repos", "exec"], ["agent", "token"], ["shutdown"], [], ["migrate", "x"]]) {
    assert.ok(runtimeRule(f)?.forbidden, f.join(" "));
  }
  assert.equal(runtimeRule(["run"]), undefined);
  assert.equal(runtimeRule(["tickets", "delete"]), undefined);
  assert.equal(runtimeRule(["memory", "record"]), undefined);
});

test("health and run parse JSON from the fake", async () => {
  const fake = fakeRuntimeLu();
  const c = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  assert.equal(c.problem, undefined);
  assert.deepEqual(await c.health(), FAKE_HEALTH);
  const list = await c.run(["run", "list", "--json"]);
  assert.ok(list.ok);
  assert.equal((list.json as any[])[0].id, FAKE_RUN_ID);
  fake.set({ down: true });
  assert.ok("error" in (await c.health()));
});

test("run refuses forbidden and unlisted verbs without spawning", async () => {
  const fake = fakeRuntimeLu();
  const c = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const r = await c.run(["set-approval-policy", "x"]);
  assert.equal(r.ok, false);
  assert.match(r.stderr, /forbidden/);
  assert.match((await c.run(["memory", "record"])).stderr, /allowlist/);
  assert.match((await c.run([])).stderr, /forbidden/);
  assert.deepEqual(fake.calls(), []);
});

test("approve-policy refused variant reports failing rules", async () => {
  const fake = fakeRuntimeLu({ policy: "refused" });
  const c = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const r = await c.run(["approve-policy", "plan-x", "--json"]);
  assert.equal(r.ok, false);
  assert.equal((r.json as any).rules[0].passed, false);
});

test("follow streams events, ends, and resumes after a sequence", async () => {
  const fake = fakeRuntimeLu();
  const c = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const seen: RunEvent[] = [];
  const r = await c.follow(FAKE_RUN_ID, (e) => seen.push(e), { signal: new AbortController().signal });
  assert.deepEqual(r, { ended: true, lastSeq: 5 });
  assert.deepEqual(seen.map((e) => e.seq), [1, 2, 3, 4, 5]);
  assert.equal(seen[4].kind, "run.completed");
  const more: RunEvent[] = [];
  await c.follow(FAKE_RUN_ID, (e) => more.push(e), { signal: new AbortController().signal, after: 3 });
  assert.deepEqual(more.map((e) => e.seq), [4, 5]);
  assert.deepEqual(fake.calls().filter((c) => c[1] === "follow").at(-1), ["run", "follow", FAKE_RUN_ID, "--after", "3", "--json"]);
  await assert.rejects(c.follow("nope", () => {}, { signal: new AbortController().signal }), /Resume with/);
});

test("missing lu reports a problem", async () => {
  const c = createRuntimeClient({ cwd: "/", luBin: "/nonexistent/lu", env: { PATH: "" } });
  assert.match(c.problem ?? "", /not found/);
  assert.equal((await c.run(["health"])).ok, false);
});

test("fake: plan approve, publication, artifacts and a failing run", async () => {
  const fake = fakeRuntimeLu();
  const c = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const ok = await c.run(["plan", "approve", "p1", "--acknowledge-hash", FAKE_PLAN.hash, "--approved-by", "ana", "--hands-off", "--json"]);
  assert.deepEqual(ok.json, { plan_id: "p1", state: "approved", approved_by: "ana", hash: FAKE_PLAN.hash });
  const bad = await c.run(["plan", "approve", "p1", "--acknowledge-hash", "sha256:x", "--json"]);
  assert.match(bad.stderr, /hash mismatch/);
  assert.equal(((await c.run(["publication", "r", "--json"])).json as any).pr_url, "https://github.com/o/r/pull/7");
  assert.match((await c.run(["run", "artifact", "r", "check-npm-test.log"])).stdout, /FAIL test\/x.test.ts\nexpected 1 got 2/);
  const kinds: string[] = [];
  const r = await c.follow(FAKE_FAILED_RUN_ID, (e) => kinds.push(e.kind), { signal: new AbortController().signal });
  assert.deepEqual(kinds, ["run.created", "validation.failed", "run.failed"]);
  assert.equal(r.ended, true);
});

test("parseFollowLine ignores junk", () => {
  assert.equal(parseFollowLine("not json"), undefined);
  assert.deepEqual(parseFollowLine('{"last_sequence":9,"state":"completed"}'), { end: { lastSeq: 9, state: "completed" } });
});
