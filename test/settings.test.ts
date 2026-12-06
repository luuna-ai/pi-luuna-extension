/**
 * src/settings.ts: defaults, the global file in Pi's agent directory, the project's .pi/luuna.json
 * (trusted projects only), precedence, and diagnostics for malformed files. No lu needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, loadSettings, settingsFiles } from "../src/settings.ts";

/** A fresh agent directory (via PI_CODING_AGENT_DIR) and project folder for one test. */
function setup(opts: { global?: string; project?: string; trusted?: boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), "pi-luuna-settings-"));
  const agentDir = join(base, "agent");
  const cwd = join(base, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const files = { global: join(agentDir, "luuna.json"), project: join(cwd, ".pi", "luuna.json") };
  if (opts.global !== undefined) writeFileSync(files.global, opts.global);
  if (opts.project !== undefined) writeFileSync(files.project, opts.project);
  const ctx: any = { cwd, isProjectTrusted: () => opts.trusted ?? true };
  return { ctx, files };
}

const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
test.after(() => {
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
});

test("defaults: workflows on, sent at once, no configured checks, nothing read", () => {
  const { ctx } = setup();
  const r = loadSettings(ctx);
  assert.deepEqual(r.settings, { workflow: { enabled: true, deliver: "send", checks: [] }, mode: "auto", autonomy: "full", watch: { intervalMs: 15000, wakeAgent: true } });
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.sources, []);
  assert.deepEqual(r.origin, {});
});

test("the files are <agent-dir>/luuna.json and <cwd>/.pi/luuna.json", () => {
  const { ctx, files } = setup();
  assert.deepEqual(settingsFiles(ctx), files);
});

test("the global file turns workflows off", () => {
  const { ctx, files } = setup({ global: JSON.stringify({ workflow: { enabled: false } }) });
  const r = loadSettings(ctx);
  assert.equal(r.settings.workflow.enabled, false);
  assert.equal(r.settings.workflow.deliver, "send");
  assert.deepEqual(r.sources, [files.global]);
  assert.equal(r.origin?.["workflow.enabled"], files.global);
  assert.deepEqual(r.diagnostics, []);
});

test("a trusted project's file overrides the global one key by key", () => {
  const { ctx, files } = setup({
    global: JSON.stringify({ workflow: { enabled: false, deliver: "insert", checks: ["npm test"] } }),
    project: JSON.stringify({ workflow: { enabled: true, checks: ["npx tsc --noEmit -p .", "node --test"] } }),
  });
  const r = loadSettings(ctx);
  assert.deepEqual(r.settings.workflow, { enabled: true, deliver: "insert", checks: ["npx tsc --noEmit -p .", "node --test"] });
  assert.deepEqual(r.sources, [files.global, files.project]);
  assert.equal(r.origin?.["workflow.enabled"], files.project);
  assert.equal(r.origin?.["workflow.deliver"], files.global);
  assert.deepEqual(r.diagnostics, []);
});

test("an untrusted project's file is ignored, with a diagnostic", () => {
  const { ctx, files } = setup({ project: JSON.stringify({ workflow: { enabled: false } }), trusted: false });
  const r = loadSettings(ctx);
  assert.equal(r.settings.workflow.enabled, true);
  assert.deepEqual(r.sources, []);
  assert.equal(r.diagnostics.length, 1);
  assert.ok(r.diagnostics[0]!.includes(files.project));
  assert.match(r.diagnostics[0]!, /does not trust this project/);
});

test("a context without isProjectTrusted counts as untrusted and does not throw", () => {
  const { ctx } = setup({ project: JSON.stringify({ workflow: { enabled: false } }) });
  delete ctx.isProjectTrusted;
  assert.equal(loadSettings(ctx).settings.workflow.enabled, true);
  ctx.isProjectTrusted = () => {
    throw new Error("boom");
  };
  assert.equal(loadSettings(ctx).settings.workflow.enabled, true);
});

test("a file that is not valid JSON is skipped as a whole; the less specific file still applies", () => {
  const { ctx, files } = setup({
    global: JSON.stringify({ workflow: { enabled: false } }),
    project: '{ "workflow": { "enabled": true, } }',
  });
  const r = loadSettings(ctx);
  assert.equal(r.settings.workflow.enabled, false, "the broken project file must not undo the global setting");
  assert.deepEqual(r.sources, [files.global]);
  assert.equal(r.diagnostics.length, 1);
  assert.ok(r.diagnostics[0]!.startsWith(`${files.project}: not valid JSON`), r.diagnostics[0]);
  assert.match(r.diagnostics[0]!, /ignoring this file/);
});

test("malformed global file: diagnostics and the defaults", () => {
  for (const text of ["", "nope", "[1, 2]", "null", '"workflow"']) {
    const { ctx, files } = setup({ global: text });
    const r = loadSettings(ctx);
    assert.deepEqual(r.settings, DEFAULT_SETTINGS, text);
    assert.equal(r.diagnostics.length, 1, text);
    assert.ok(r.diagnostics[0]!.startsWith(files.global), r.diagnostics[0]);
    assert.match(r.diagnostics[0]!, /Example: \{ "workflow"/);
  }
});

test("a wrong value skips only that key, says what is allowed and what is used instead", () => {
  const { ctx } = setup({
    global: JSON.stringify({ workflow: { enabled: "yes", deliver: "paste", checks: "npm test" } }),
  });
  const r = loadSettings(ctx);
  assert.deepEqual(r.settings, DEFAULT_SETTINGS);
  assert.equal(r.diagnostics.length, 3);
  assert.match(r.diagnostics[0]!, /workflow\.enabled must be true or false \(got "yes"\); using true\./);
  assert.match(r.diagnostics[1]!, /workflow\.deliver must be "send" or "insert" \(got "paste"\); using "send"\./);
  assert.match(r.diagnostics[2]!, /workflow\.checks must be a list/);
  for (const checks of [[""], [42], ["ok", "bad\nline"], Array(21).fill("x")]) {
    const { ctx } = setup({ global: JSON.stringify({ workflow: { checks } }) });
    const r = loadSettings(ctx);
    assert.deepEqual(r.settings.workflow.checks, [], JSON.stringify(checks));
    assert.equal(r.diagnostics.length, 1);
  }
});

test("unknown keys are reported, known ones still apply", () => {
  const { ctx } = setup({ global: JSON.stringify({ workflows: {}, workflow: { enable: false, deliver: "insert" } }) });
  const r = loadSettings(ctx);
  assert.equal(r.settings.workflow.deliver, "insert");
  assert.equal(r.settings.workflow.enabled, true);
  assert.equal(r.diagnostics.length, 2);
  assert.match(r.diagnostics[0]!, /unknown key "workflows"/);
  assert.match(r.diagnostics[1]!, /unknown key "workflow\.enable"/);
});

test('"workflow" that is not an object is reported', () => {
  const { ctx } = setup({ global: JSON.stringify({ workflow: false }) });
  const r = loadSettings(ctx);
  assert.equal(r.settings.workflow.enabled, true);
  assert.match(r.diagnostics[0]!, /"workflow" must be an object/);
});

test("an unreadable settings path gives a diagnostic, not an exception", () => {
  const { ctx, files } = setup();
  mkdirSync(files.global); // a folder where the file should be: EISDIR
  const r = loadSettings(ctx);
  assert.deepEqual(r.settings, DEFAULT_SETTINGS);
  assert.match(r.diagnostics[0]!, /could not be read \(EISDIR\)/);
});

test("a byte-order mark is accepted, and results never share DEFAULT_SETTINGS", () => {
  const { ctx } = setup({ global: `\ufeff${JSON.stringify({ workflow: { checks: ["npm test"] } })}` });
  const r = loadSettings(ctx);
  assert.deepEqual(r.diagnostics, []);
  r.settings.workflow.enabled = false;
  r.settings.workflow.checks!.push("mutated");
  assert.deepEqual(DEFAULT_SETTINGS, { workflow: { enabled: true, deliver: "send", checks: [] }, mode: "auto", autonomy: "full", watch: { intervalMs: 15000, wakeAgent: true } });
});

test('a project may turn "send" into "insert", but not a global "insert" back into "send"', () => {
  const up = setup({ project: JSON.stringify({ workflow: { deliver: "insert" } }) });
  const r1 = loadSettings(up.ctx);
  assert.equal(r1.settings.workflow.deliver, "insert");
  assert.deepEqual(r1.diagnostics, []);

  const down = setup({
    global: JSON.stringify({ workflow: { deliver: "insert" } }),
    project: JSON.stringify({ workflow: { deliver: "send", enabled: true } }),
  });
  const r2 = loadSettings(down.ctx);
  assert.equal(r2.settings.workflow.deliver, "insert");
  assert.equal(r2.origin?.["workflow.deliver"], down.files.global);
  assert.equal(r2.origin?.["workflow.enabled"], down.files.project, "the file's other keys still apply");
  assert.equal(r2.diagnostics.length, 1);
  assert.equal(
    r2.diagnostics[0],
    `${down.files.project}: workflow.deliver "send" ignored: ${down.files.global} sets "insert", and a project file cannot turn review off.`,
  );

  const same = setup({ global: JSON.stringify({ workflow: { deliver: "send" } }), project: JSON.stringify({ workflow: { deliver: "send" } }) });
  assert.deepEqual(loadSettings(same.ctx).diagnostics, []);
});

test("mode, watch, autonomy and approver: valid values, bad values, and what a project file may not do", () => {
  const { ctx } = setup({
    global: JSON.stringify({ mode: "runtime", autonomy: "supervised", approver: "Owner Name", watch: { intervalMs: 5000 } }),
    project: JSON.stringify({ autonomy: "full", approver: "Someone Else", mode: "bogus", watch: { wakeAgent: "yes", extra: 1 } }),
  });
  const r = loadSettings(ctx);
  assert.equal(r.settings.mode, "runtime");
  assert.equal(r.settings.autonomy, "supervised");
  assert.equal(r.settings.approver, "Owner Name");
  assert.deepEqual(r.settings.watch, { intervalMs: 5000, wakeAgent: false });
  const text = r.diagnostics.join("\n");
  assert.match(text, /autonomy "full" ignored/);
  assert.match(text, /approver ignored: only the owner's global file/);
  assert.match(text, /mode must be/);
  assert.match(text, /watch\.wakeAgent must be/);
  assert.match(text, /unknown key "watch\.extra"/);
});

test("approver rejects an agent identity; full autonomy wakes the agent by default", () => {
  const { ctx } = setup({ global: JSON.stringify({ approver: "agent:pi" }) });
  const r = loadSettings(ctx);
  assert.equal(r.settings.approver, undefined);
  assert.equal(r.settings.watch?.wakeAgent, true);
  assert.match(r.diagnostics.join("\n"), /approver must be/);
});
