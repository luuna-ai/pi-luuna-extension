/**
 * Bug 9 (live trial 2026-12-06): `lu` is often the launcher (sh -> python3 launch.py), which runs the
 * real luuna-tui as a CHILD. Killing only the launcher pid orphaned `luuna-tui run follow` forever.
 * The fake launcher here is a shell script that runs a long-lived node grandchild (ignoring SIGTERM)
 * with a unique marker argument; no process carrying the marker may survive.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { runLu } from "../src/lu.ts";

const RUN = "workflow-1f282f69-ebfb-46c7-affd-869454f842e8";
const ev = (sequence: number, type: string) => JSON.stringify({ sequence, type, timestamp: "2026-12-06T15:36:53.104Z", run_id: RUN, payload: {} });

function launcher(followEvents: string[], opts: { background?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "launcher-"));
  const marker = `luuna-test-marker-${randomUUID()}`;
  const tui = join(dir, "tui.js");
  writeFileSync(tui, `
process.on("SIGTERM", () => {});
const a = process.argv.slice(2);
if (a[0] === "run" && a[1] === "show") { process.stdout.write(JSON.stringify({ id: a[2], state: "implementing" }) + "\\n"); process.exit(0); }
for (const l of ${JSON.stringify(followEvents)}) process.stdout.write(l + "\\n");
setInterval(() => {}, 1000);
`);
  const bin = join(dir, "lu");
  // Like ~/.local/bin/lu -> launch.py: the real binary runs as a child, not exec'd.
  writeFileSync(bin, opts.background
    ? `#!/bin/sh\n"${process.execPath}" "${tui}" "$@" ${marker} >/dev/null 2>&1 &\nexit 0\n`
    : `#!/bin/sh\ntrap '' TERM\n"${process.execPath}" "${tui}" "$@" ${marker}\n`);
  chmodSync(bin, 0o755);
  return { bin, dir, marker };
}

function survivors(marker: string): number[] {
  const out = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  return out.split("\n").filter((l) => l.includes(marker) && !l.includes("ps -axo")).map((l) => Number(l.trim().split(/\s+/)[0]));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/**
 * Descendants still alive after polling every 100 ms for up to `ms` (10 s: process exit is slow under
 * load). An empty list passes; a descendant that genuinely survives is still returned, so the test fails.
 */
async function noneLeft(marker: string, ms = 10_000): Promise<number[]> {
  const end = Date.now() + ms;
  let left = survivors(marker);
  while (left.length && Date.now() < end) {
    await sleep(100);
    left = survivors(marker);
  }
  return left;
}

/** Wait (up to 10 s) until the launcher's grandchild is running, so an abort really has something to kill. */
async function started(marker: string, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (!survivors(marker).length && Date.now() < end) await sleep(100);
  return survivors(marker).length > 0;
}

const posix = process.platform !== "win32";

test("bug 9: a follow that ends on pr_opened leaves no descendant", { skip: !posix }, async () => {
  const l = launcher([ev(1, "run.created"), ev(929, "publication.pr_opened")]);
  const client = createRuntimeClient({ cwd: l.dir, luBin: l.bin });
  const r = await client.follow(RUN, () => {}, { signal: new AbortController().signal, idleMs: 60_000 });
  assert.equal(r.ended, true);
  assert.deepEqual(await noneLeft(l.marker), []);
});

test("bug 9: aborting a follow (Esc) leaves no descendant", { skip: !posix }, async () => {
  const l = launcher([ev(1, "run.created")]);
  const client = createRuntimeClient({ cwd: l.dir, luBin: l.bin });
  const ctl = new AbortController();
  const p = client.follow(RUN, () => {}, { signal: ctl.signal, idleMs: 60_000 });
  assert.ok(await started(l.marker), "the grandchild started");
  ctl.abort();
  assert.equal((await p).ended, false);
  assert.deepEqual(await noneLeft(l.marker), []);
});

test("bug 9: runLu timeout and abort leave no descendant", { skip: !posix }, async () => {
  const l = launcher([]);
  const r = await runLu(l.bin, ["run", "follow", RUN], { cwd: l.dir, env: process.env, timeoutMs: 500 });
  assert.equal(r.timedOut, true);
  assert.deepEqual(await noneLeft(l.marker), []);
  const ctl = new AbortController();
  const p = runLu(l.bin, ["run", "follow", RUN], { cwd: l.dir, env: process.env, signal: ctl.signal, timeoutMs: 60_000 });
  assert.ok(await started(l.marker), "the grandchild started before the abort");
  ctl.abort();
  assert.equal((await p).code, 130);
  assert.deepEqual(await noneLeft(l.marker), []);
});

test("bug 9: a launcher that exits normally leaves no grandchild in its group", { skip: !posix }, async () => {
  const l = launcher([], { background: true });
  const r = await runLu(l.bin, ["run", "follow", RUN], { cwd: l.dir, env: process.env, timeoutMs: 10_000 });
  assert.equal(r.code, 0);
  assert.deepEqual(await noneLeft(l.marker), []);
});
