/** src/mode.ts: mode resolution, the allow check, and preflight warnings. No real runtime. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countActiveRuns, isAllowed, latestBaseline, launcherBinary, preflight, preflightWarnings, resolveMode } from "../src/mode.ts";
import { createRuntimeClient } from "../src/runtime-client.ts";
import { FAKE_HEALTH, FAKE_RUNS, fakeRuntimeLu } from "./fake-runtime-lu.ts";

const ok = { status: "ok", build_identity: "sha256:abc" };

test("resolveMode: auto follows health, local never, runtime falls back with a reason", () => {
  assert.equal(resolveMode("auto", ok).mode, "runtime");
  assert.equal(resolveMode("auto", { error: "down" }).mode, "local");
  assert.match(resolveMode("auto", { error: "down" }).reason, /down/);
  assert.equal(resolveMode("auto", undefined).mode, "local");
  assert.equal(resolveMode("auto", { status: "degraded", build_identity: "" }).mode, "local");
  assert.equal(resolveMode("local", ok).mode, "local");
  assert.equal(resolveMode("runtime", ok).mode, "runtime");
  const r = resolveMode("runtime", { error: "refused" });
  assert.equal(r.mode, "local");
  assert.match(r.reason, /set to runtime.*refused/);
});

test("isAllowed: runtime allowlist in runtime mode, local probe otherwise", async () => {
  const local = async (a: string[]) => a[0] === "tickets" && a[1] === "ready";
  assert.deepEqual(await isAllowed("runtime", ["run", "list", "--json"], local), { ok: true, via: "runtime" });
  assert.deepEqual(await isAllowed("runtime", ["plan", "approve", "p1"], local), { ok: true, via: "runtime", confirm: true });
  const forbidden = await isAllowed("runtime", ["set-approval-policy"], local);
  assert.equal(forbidden.ok, false);
  assert.match((forbidden as any).reason, /forbidden/);
  assert.deepEqual(await isAllowed("runtime", ["tickets", "ready"], local), { ok: true, via: "local" });
  assert.equal((await isAllowed("local", ["run", "list"], local)).ok, false);
  assert.deepEqual(await isAllowed("local", ["tickets", "ready"], local), { ok: true, via: "local" });
  assert.equal((await isAllowed("runtime", [], local)).ok, false);
});

test("preflightWarnings: each check, and none when all is well", () => {
  assert.deepEqual(preflightWarnings({ launcherBuiltAt: 2, headCommitAt: 1, baseline: { state: "passed", commit: "abc" }, head: "abc123", branch: "main", defaultBranch: "main", dirtyStoreFiles: 3, activeRuns: 0 }), []);
  const all = preflightWarnings({
    launcherBuiltAt: 1, headCommitAt: 2, buildHash: "sha256:feedface", launcherPath: "/x/debug/luuna-runtime",
    baseline: { state: "failed", commit: "abc" }, branch: "feat", defaultBranch: "main", dirtyStoreFiles: 2, activeRuns: 4,
  });
  assert.equal(all.length, 5, all.join("\n"));
  assert.match(all[0]!, /Stale build.*launch\.py build/);
  assert.match(all[1]!, /baseline is failed/);
  assert.match(all[2]!, /not main/);
  assert.match(all[3]!, /2 uncommitted \.luuna/);
  assert.match(all[4]!, /4 runs executing.*probably at its limit \(about 4/);
  assert.match(preflightWarnings({ baseline: null })[0]!, /No baseline/);
  assert.match(preflightWarnings({ baseline: { state: "passed", commit: "aaa" }, head: "bbb111" })[0]!, /not at the current base/);
  assert.match(preflightWarnings({ activeRuns: 2 })[0]!, /2 run\(s\) executing/);
});

test("countActiveRuns and latestBaseline parse runtime JSON", () => {
  assert.equal(countActiveRuns(FAKE_RUNS), 1);
  assert.equal(countActiveRuns({ runs: [] }), 0);
  assert.equal(countActiveRuns("nope"), undefined);
  assert.equal(latestBaseline([]), null);
  assert.deepEqual(latestBaseline([
    { status: "failed", commit: "old", recorded_at: "2026-01-01" },
    { status: "passed", commit: "new", recorded_at: "2026-02-01" },
  ]), { state: "passed", commit: "new" });
});

test("launcherBinary reads target_dir from runtime.json", () => {
  const home = mkdtempSync(join(tmpdir(), "mode-home-"));
  assert.equal(launcherBinary(home), undefined);
  mkdirSync(join(home, ".config", "luuna"), { recursive: true });
  writeFileSync(join(home, ".config", "luuna", "runtime.json"), JSON.stringify({ target_dir: "~/.cache/luuna/launcher-target" }));
  assert.equal(launcherBinary(home), join(home, ".cache/luuna/launcher-target/debug/luuna-runtime"));
});

test("preflight against the fake runtime: active runs and baseline", async () => {
  const fake = fakeRuntimeLu();
  const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
  const home = mkdtempSync(join(tmpdir(), "mode-home-"));
  const warnings = await preflight(client, fake.dir, { health: FAKE_HEALTH, home });
  assert.ok(warnings.some((w) => /1 run\(s\) executing/.test(w)), warnings.join("\n"));
  assert.ok(fake.calls().some((c) => c[0] === "baselines" && c.includes("--json")));
  fake.set({ baselines: [] });
  assert.ok((await preflight(client, fake.dir, { home })).some((w) => /No baseline/.test(w)));
});
