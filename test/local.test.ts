import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_CONTEXT_CHARS, gatherPrime } from "../src/context.ts";
import { LocalVerbProbe, resolveLu, runLu, scrubbedEnv } from "../src/lu.ts";

test("resolve a checkout launcher to its native client without running it", { skip: process.platform === "win32" }, t => {
  const dir = mkdtempSync(join(tmpdir(), "lu-launcher-test-"));
  const oldConfig = process.env.LUUNA_LAUNCH_CONFIG;
  const oldTarget = process.env.CARGO_TARGET_DIR;
  const oldRepo = process.env.LUUNA_REPO;
  t.after(() => {
    for (const [key, value] of Object.entries({ LUUNA_LAUNCH_CONFIG: oldConfig, CARGO_TARGET_DIR: oldTarget, LUUNA_REPO: oldRepo })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  delete process.env.CARGO_TARGET_DIR;
  delete process.env.LUUNA_REPO;
  const shim = join(dir, "lu");
  const target = join(dir, "my-build", "debug");
  mkdirSync(target, { recursive: true });
  const client = join(target, "luuna-tui");
  writeFileSync(client, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  writeFileSync(shim, '#!/bin/sh\nexec python3 "$HOME/.config/luuna/launch.py" client "$@"\n', { mode: 0o755 });
  process.env.LUUNA_LAUNCH_CONFIG = join(dir, "runtime.json");
  assert.equal(resolveLu(shim), undefined);
  writeFileSync(process.env.LUUNA_LAUNCH_CONFIG, JSON.stringify({ repository: dir, target_dir: "my-build" }));
  assert.equal(resolveLu(shim), client);
  chmodSync(client, 0o644);
  assert.equal(resolveLu(shim), undefined);
});

test("budgeted context reserves room for intent and unsupported verbs never execute", { skip: process.platform === "win32" }, async () => {
  const root = mkdtempSync(join(tmpdir(), "lu-context-test-"));
  for (const store of ["missions", "roots"]) {
    const dir = join(root, ".luuna", store);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "config.yaml"), "project: test");
  }
  const binary = join(root, "lu");
  writeFileSync(binary, [
    "#!/bin/sh",
    'if [ "$1" = "--component-verb" ]; then [ "$2" = "prime" ] || [ "$2" = "intent" ]; exit $?; fi',
    'case "$1" in',
    '  prime) awk \'BEGIN { for (i=0; i<20000; i++) printf "x" }\' ;;',
    '  intent) echo "Owner intent from the current repository" ;;',
    '  *) echo "unexpected dispatch" ;;',
    'esac',
  ].join("\n"), { mode: 0o755 });
  const client = new LocalVerbProbe(binary);
  const text = await gatherPrime(client, root);
  assert.ok(text.length <= MAX_CONTEXT_CHARS);
  assert.match(text, /abridged/);
  assert.match(text, /Owner intent/);
  const refusal = await client.run(["plan", "list"], { cwd: root });
  assert.equal(refusal.stdout, "");
  assert.notEqual(refusal.code, 0);
  assert.equal((await runLu(binary, ["intent", "prime"], { cwd: root, signal: AbortSignal.abort() })).code, 130);
});

test("lu runs with no runtime connection, no auto-start, no inherited git paths and no gh telemetry", () => {
  const vars = { LUUNA_URL: "http://127.0.0.1:4242", LUUNA_API_TOKEN: "secret", GIT_DIR: "/elsewhere/.git", GIT_WORK_TREE: "/elsewhere", GH_TELEMETRY: "true" };
  const old = Object.fromEntries(Object.keys(vars).map(k => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    const env = scrubbedEnv("agent:pi");
    for (const key of ["LUUNA_URL", "LUUNA_API_TOKEN", "GIT_DIR", "GIT_WORK_TREE"]) assert.equal(env[key], undefined, key);
    assert.equal(env.LUUNA_NO_AUTO_START, "1");
    // gh, which lu prime can run for the current PR, would otherwise write $HOME/.local/state/gh/device-id.
    assert.equal(env.GH_TELEMETRY, "false");
    assert.equal(env.ROOTS_AGENT, "agent:pi");
    assert.equal(env.LUUNA_ROOTS_AGENT, "agent:pi");
  } finally {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("LU_BIN is the only candidate when set", { skip: process.platform === "win32" }, t => {
  const old = process.env.LU_BIN;
  t.after(() => { if (old === undefined) delete process.env.LU_BIN; else process.env.LU_BIN = old; });
  process.env.LU_BIN = join(mkdtempSync(join(tmpdir(), "lu-bin-test-")), "missing-lu");
  assert.equal(resolveLu(), undefined);
});
