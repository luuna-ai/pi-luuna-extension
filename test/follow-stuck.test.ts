/**
 * Bugs 7 and 8 (live trial 2026-12-06): `lu run follow` on a settled run never closes its stream, and
 * a child that ignores SIGTERM must not hold Esc or a timeout. The fake lu here ignores SIGTERM and
 * never closes `run follow`; it answers `run show` from a state file.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntimeClient, type RunEvent } from "../src/runtime-client.ts";
import { runLu } from "../src/lu.ts";

const RUN = "workflow-1f282f69-ebfb-46c7-affd-869454f842e8";
const ev = (sequence: number, type: string, payload: unknown = {}) => ({ schema_version: "0.1", sequence, timestamp: "2026-12-06T15:36:53.104Z", run_id: RUN, type, payload });
const PUBLISHED = [
  ev(1, "run.created", { state: "discovered" }),
  ev(3, "plan.ready", { state: "plan_ready" }),
  ev(888, "run.validating", { state: "validating" }),
  ev(926, "candidate.review_finished", { review: { verdict: "passed" } }),
  ev(928, "publication.pushed", { repository_id: "dotfiles-mac" }),
  ev(929, "publication.pr_opened", { repository_id: "dotfiles-mac", number: 1, url: "https://github.com/dev-owner/dotfiles-mac/pull/1" }),
  ev(930, "workflow.hands_off_resumed", { reason: "runtime restarted; the hands-off workflow continues" }),
];

function stuckLu(state: { show: string; events: unknown[] }) {
  const dir = mkdtempSync(join(tmpdir(), "stuck-lu-"));
  const file = join(dir, "state.json");
  const pids = join(dir, "pids");
  writeFileSync(file, JSON.stringify(state));
  writeFileSync(pids, "");
  const bin = join(dir, "lu");
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const st = JSON.parse(fs.readFileSync(${JSON.stringify(file)}, "utf8"));
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(pids)}, process.pid + " " + a.slice(0, 2).join(" ") + "\\n");
process.on("SIGTERM", () => {});
if (a[0] === "run" && a[1] === "show") { process.stdout.write(JSON.stringify({ id: a[2], state: st.show }) + "\\n"); process.exit(0); }
if (a[0] === "run" && a[1] === "follow") { for (const e of st.events) process.stdout.write(JSON.stringify(e) + "\\n"); }
setInterval(() => {}, 1000);
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    dir,
    set: (s: Partial<typeof state>) => writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), ...s })),
    pids: (verb: string) => readFileSync(pids, "utf8").split("\n").filter((l) => l.endsWith(verb)).map((l) => Number(l.split(" ")[0])),
  };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gone(pid: number, ms = 4000) {
  const end = Date.now() + ms;
  while (alive(pid) && Date.now() < end) await sleep(50);
  return !alive(pid);
}

test("bug 7: follow ends on publication.pr_opened although the stream never closes", async () => {
  const fake = stuckLu({ show: "running", events: PUBLISHED });
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const seen: RunEvent[] = [];
  const t0 = Date.now();
  const r = await client.follow(RUN, (e) => seen.push(e), { signal: new AbortController().signal, idleMs: 60_000 });
  assert.equal(r.ended, true);
  assert.equal(r.lastSeq, 929);
  assert.equal(seen.at(-1)!.kind, "publication.pr_opened");
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
  const [pid] = fake.pids("run follow");
  assert.ok(await gone(pid!), "the follow child is killed (SIGKILL after it ignored SIGTERM)");
});

test("bug 7: following an already-settled run replays its events and returns", async () => {
  const fake = stuckLu({ show: "reviewed", events: PUBLISHED.slice(0, 4) });
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const seen: RunEvent[] = [];
  const t0 = Date.now();
  const r = await client.follow(RUN, (e) => seen.push(e), { signal: new AbortController().signal, idleMs: 60_000 });
  assert.equal(r.ended, true);
  assert.equal(seen.length, 4, "the history is replayed first");
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
});

test("bug 7: a live run that goes quiet ends once run show says it is waiting", async () => {
  const fake = stuckLu({ show: "validating", events: PUBLISHED.slice(0, 3) });
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const ctl = new AbortController();
  const box: { result?: { ended: boolean } } = {};
  const p = client.follow(RUN, () => {}, { signal: ctl.signal, idleMs: 300 }).then((r) => (box.result = r));
  await sleep(1200);
  assert.ok(box.result === undefined, "still validating: keeps following");
  fake.set({ show: "testing_blocked" });
  await Promise.race([p, sleep(4000)]);
  assert.equal((box as { result?: { ended: boolean } }).result?.ended, true);
});

test("bug 8: abort resolves at once and kills a child that ignores SIGTERM", async () => {
  const fake = stuckLu({ show: "implementing", events: PUBLISHED.slice(0, 2) });
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const ctl = new AbortController();
  const p = client.follow(RUN, () => {}, { signal: ctl.signal, idleMs: 60_000 });
  await sleep(800);
  const [pid] = fake.pids("run follow");
  assert.ok(pid && alive(pid));
  const t0 = Date.now();
  ctl.abort();
  const r = await p;
  assert.ok(Date.now() - t0 < 200, `abort took ${Date.now() - t0} ms`);
  assert.equal(r.ended, false);
  assert.ok(await gone(pid!), "SIGKILL follows the ignored SIGTERM");
});

test("bug 8: runLu answers on timeout and on abort without waiting for the child's close", async () => {
  const fake = stuckLu({ show: "running", events: [] });
  const t0 = Date.now();
  const r = await runLu(fake.bin, ["run", "follow", RUN], { cwd: fake.dir, env: process.env, timeoutMs: 400 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 1500, `timeout took ${Date.now() - t0} ms`);
  const ctl = new AbortController();
  const p = runLu(fake.bin, ["run", "follow", RUN], { cwd: fake.dir, env: process.env, signal: ctl.signal, timeoutMs: 60_000 });
  await sleep(500);
  const t1 = Date.now();
  ctl.abort();
  assert.equal((await p).code, 130);
  assert.ok(Date.now() - t1 < 200, `abort took ${Date.now() - t1} ms`);
  for (const pid of fake.pids("run follow")) assert.ok(await gone(pid), `pid ${pid} killed`);
});
