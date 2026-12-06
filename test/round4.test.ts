/**
 * Live trial round 4 (dogfood 0c0e, 1b33, 2489, b528, b51c, and the doubled footer): defaults to the
 * current project, run-kind refusals, run events/audit summaries, one status line.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertPositionals, runKindProblem, withDefaults } from "../src/runtime-defaults.ts";
import { usageProblem } from "../src/runtime-usage.ts";
import { verbSummary } from "../src/runtime-summaries.ts";
import { clearProjectCache, createRunWatcher, WATCH_KEY } from "../src/runtime-watch.ts";
import { REAL2 } from "./real-runtime-json-2.ts";

function gitRepo(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "r4-repo-")));
  execFileSync("git", ["init", "-q", dir]);
  return dir;
}

/** A client answering `projects` and `project <id>` like the real runtime. */
function projectClient(root: string, repos: string[]) {
  const calls: string[][] = [];
  return {
    calls,
    run: async (args: string[]) => {
      calls.push(args);
      if (args[0] === "projects") return { ok: true, code: 0, json: [{ id: "other" }, { id: "pi-luuna-extension" }], stdout: "", stderr: "" };
      if (args[0] === "project" && args[1] === "other") return { ok: true, code: 0, json: { project: { id: "other" }, repositories: [{ repository_id: "x", local_path: "/nowhere" }] }, stdout: "", stderr: "" };
      if (args[0] === "project") {
        return { ok: true, code: 0, stdout: "", stderr: "", json: { project: { id: "pi-luuna-extension" }, repositories: repos.map((r, i) => ({ project_id: "pi-luuna-extension", repository_id: r, local_path: i === 0 ? root : `/elsewhere/${r}` })) } };
      }
      return { ok: false, code: 1, stdout: "", stderr: "unexpected" };
    },
  };
}

test("0c0e: baseline with no args defaults to this project and its single repository", async () => {
  clearProjectCache();
  const root = gitRepo();
  const c = projectClient(root, ["pi-luuna-extension"]);
  const r = await withDefaults(["baseline", "--json"], c, root);
  assert.ok("args" in r);
  assert.deepEqual(r.args, ["baseline", "pi-luuna-extension", "pi-luuna-extension", "--json"]);
  assert.match(r.note!, /this checkout's runtime project and its repository/);
  const partial = await withDefaults(["baseline", "pi-luuna-extension", "--include-optional"], c, root);
  assert.ok("args" in partial);
  assert.deepEqual(partial.args, ["baseline", "pi-luuna-extension", "pi-luuna-extension", "--include-optional"]);
  for (const v of ["baselines", "approval-policy", "project"]) {
    const d = await withDefaults([v, "--json"], c, root);
    assert.ok("args" in d);
    assert.deepEqual(d.args, [v, "pi-luuna-extension", "--json"], v);
  }
  const given = await withDefaults(["approval-policy", "luuna", "--json"], c, root);
  assert.ok("args" in given && given.args[1] === "luuna" && !given.note);
});

test("0c0e: several repositories are listed instead of guessed", async () => {
  clearProjectCache();
  const root = gitRepo();
  const r = await withDefaults(["baseline"], projectClient(root, ["app", "docs"]), root);
  assert.ok("error" in r);
  assert.match(r.error, /has 2 repositories: app, docs\. Baseline each one: lu_runtime \{args:\["baseline","pi-luuna-extension","<repository>"\]\}/);
});

test("0c0e: outside a registered project the agent is told to list projects", async () => {
  clearProjectCache();
  const r = await withDefaults(["baselines"], projectClient("/nope", ["a"]), gitRepo());
  assert.ok("error" in r);
  assert.match(r.error, /not a registered runtime project/);
});

test("1b33: the invented repositories verb points to project <id>", () => {
  const p = usageProblem(["repositories", "pi-luuna-extension", "--json"])!;
  assert.match(p, /lu project <project>` lists a project's repositories/);
  assert.match(usageProblem(["baseline", "a", "b", "c"])!, /usage is `lu baseline <project> <repository>`/);
});

test("insertPositionals keeps flags and their values in place", () => {
  assert.deepEqual(insertPositionals(["baseline", "--json"], ["p", "r"]), ["baseline", "p", "r", "--json"]);
  assert.deepEqual(insertPositionals(["--limit", "5", "baselines"], ["p"]), ["--limit", "5", "baselines", "p"]);
});

test("2489: publication, candidate and diff on a non-workflow run are refused with the verb that fits", () => {
  assert.match(runKindProblem(["publication", "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31", "--json"])!,
    /^publication applies to workflow runs; scouting-fc02e38b-\S+ is a scouting run, see `scouting <id>`/);
  assert.match(runKindProblem(["run", "candidate", "exploration-021e3282"])!, /run candidate applies to workflow runs; .* exploration run/);
  assert.match(runKindProblem(["run", "diff", "baseline-1"])!, /baseline run, see `baselines <project>`/);
  assert.equal(runKindProblem(["publication", "workflow-1f282f69"]), undefined);
  assert.equal(runKindProblem(["run", "show", "scouting-1"]), undefined);
});

test("b528: run events puts the scout verdicts and their reasons first", () => {
  const t = verbSummary(["run", "events", "scouting-fc02e38b", "--json"], REAL2.scoutingEvents);
  const lines = t.split("\n");
  assert.match(lines[1]!, /event\(s\); by kind: scout\.tool_call \d+/);
  assert.equal(lines[2], "- #58 scouting.scout_finished: code-paths · invalid · evidence[1].quote holds a control character");
  assert.match(t, /#59 scouting\.scout_finished: tests-checks · valid/);
  assert.match(t, /#61 scouting\.plan_proposed: plan hash e1353c40/);
  assert.doesNotMatch(t, /scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31\n- scouting-fc02e38b/);
  assert.ok(lines.length <= 15);
});

test("b51c: run audit shows issues and gates first and omits the diagrams", () => {
  const t = verbSummary(["run", "audit", "scouting-fc02e38b", "--json"], REAL2.scoutingAudit);
  assert.match(t, /scouting scouting-fc02e38b-\S+ · completed · 44s · 63 events · integrity ok/);
  assert.match(t, /issues: 1 error\(s\), 0 warning\(s\) · gates: 4 passed, 0 not passed/);
  assert.match(t, /- error #58 scouting\.scout_finished: reason: evidence\[1\]\.quote holds a control character/);
  assert.doesNotMatch(t, /flowchart|gantt\n|dateFormat/);
  assert.match(t, /diagrams omitted/);
  const w = verbSummary(["run", "audit", "workflow-1f282f69", "--json"], REAL2.workflowAudit);
  assert.match(w, /gates: approval=passed, sandbox=passed x2, validation=passed, review=passed, publication=passed x3/);
  assert.match(w, /agents: writer sandbox on, reviewer \(openai\/gpt-6\.1-sol\) sandbox on/);
});

test("footer: the watcher sets no status line of its own and reports count changes once", async () => {
  const state = { runs: [{ id: "workflow-a", project_id: "p", state: "running", metadata: { kind: "workflow" } }] as any[] };
  const client: any = { problem: undefined, health: async () => ({ status: "ok", build_identity: "sha256:ab" }), run: async () => ({ ok: true, code: 0, json: state.runs, stdout: "", stderr: "" }) };
  const changes: string[] = [];
  const status = new Map<string, unknown>();
  const ctx: any = { hasUI: true, ui: { setWidget() {}, setStatus: (k: string, v: unknown) => status.set(k, v), notify() {} } };
  const w = createRunWatcher({ client: () => client, project: () => "p", settings: () => ({ intervalMs: 600_000, wakeAgent: false }), onChange: () => changes.push(String(w.executing().length)) });
  w.start({ appendEntry() {}, sendMessage() {} } as any, ctx);
  await w.poll();
  await w.poll();
  assert.equal(status.get(WATCH_KEY), undefined);
  assert.deepEqual(changes, ["1"], "one change for the first count, none for a repeat");
  state.runs[0].state = "plan_ready";
  await w.poll();
  assert.deepEqual(changes, ["1", "0"]);
  w.stop();
});
