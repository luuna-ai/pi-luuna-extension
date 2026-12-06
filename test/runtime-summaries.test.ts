/** Bug 6: verb-specific model summaries of real `lu <verb> --json` answers (test/real-runtime-json.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { verbSummary } from "../src/runtime-summaries.ts";
import { summarize } from "../src/runtime-tools.ts";
import { REAL } from "./real-runtime-json.ts";

const NOW = Date.parse("2026-12-06T18:00:00Z");
const lines = (t: string) => t.split("\n");
function check(t: string, cmd: string) {
  assert.ok(lines(t).length <= 15, `${lines(t).length} lines:\n${t}`);
  assert.equal(lines(t).at(-1), `more: lu ${cmd}`);
}

test("health: status, build hash8 and Pi version", () => {
  const t = verbSummary(["health", "--json"], REAL.health, NOW);
  assert.match(t, /status: ok · build 8aca80f1 · Pi 1\.8\.0 \(min 1\.3\.0\)/);
  check(t, "health --json");
});

test("baselines: newest first with status, commit8, manifest rev, age and checks", () => {
  const t = verbSummary(["baselines", "dotfiles-mac", "--json"], REAL.baselines, NOW);
  assert.match(t, /- passed · commit 7e83c284 · manifest rev 2 · \d+[smhd] ago · 8 check\(s\), none failing/);
  const failing = structuredClone(REAL.baselines);
  failing[0].status = "failed";
  failing[0].results[1].status = "failed";
  assert.match(verbSummary(["baselines", "p", "--json"], failing, NOW), /failed · commit 7e83c284 .* failing: agent-workspace=failed/);
  assert.match(verbSummary(["baselines", "p", "--json"], [], NOW), /No baselines/);
  check(t, "baselines dotfiles-mac --json");
});

test("approval-policy: none (revision 0), or revision, hash8, repos, paths, budgets, expiry", () => {
  const none = summarize(["approval-policy", "pi-luuna-extension", "--json"], REAL.policyNone);
  assert.match(none, /No approval policy \(revision 0\)/);
  const t = summarize(["approval-policy", "luuna", "--json"], REAL.policy);
  assert.match(t, /revision 3 · hash 39bc8ce8/);
  assert.match(t, /repos: luuna/);
  assert.match(t, /allowed: \*\* · forbidden: \.github\/\*\* · forbid: ci/);
  assert.match(t, /budgets: cost \$1000 · attempts 10 · workers 4 · repairs 10 · passing baseline required/);
  assert.match(t, /expires: 2027-01-06T00:00:00Z/);
  check(t, "approval-policy luuna --json");
});

test("run show and run list: kind, state, ticket, plan, age", () => {
  const t = verbSummary(["run", "show", "1f282f69", "--json"], REAL.runShow, NOW);
  assert.match(t, /workflow-1f282f69-\S+ · workflow · reviewed · ticket ticket-5baaf922-\S+ · plan plan-ticket-5baaf922-\S+ · \d+h old/);
  const l = verbSummary(["run", "list", "--json"], REAL.runList, NOW);
  assert.match(l, /^lu run list:\n12 run\(s\), newest first:/);
  assert.ok(lines(l).length <= 15);
});

test("plan show: hash, base, paths, checks, criteria, budgets", () => {
  const t = verbSummary(["plan", "show", "plan-ticket-5baaf922", "--json"], REAL.planShow, NOW);
  assert.match(t, /hash sha256:61a58431/);
  assert.match(t, /base dotfiles-mac@7e83c284/);
  assert.match(t, /paths: README\.md, rex\/readme\.md, rex\/tests\/rex_test\.lua/);
  assert.match(t, /checks: shortcuts-data/);
  assert.match(t, /budgets: workers 1 · attempts 3 · timeout 3600s · cost \$4\.00/);
  assert.match(t, /criteria \(\d+\):\n- Running the documented command/);
  check(t, "plan show plan-ticket-5baaf922 --json");
});

test("scouting: state, each scout, plan id and hash, approval next step", () => {
  const t = verbSummary(["scouting", "scouting-b29953bf", "--json"], REAL.scouting, NOW);
  assert.match(t, /settled/);
  assert.match(t, /- code-paths: valid\n- expertise: valid\n- tests-checks: valid/);
  assert.match(t, /plan plan-ticket-5baaf922-\S+ · hash sha256:61a58431/);
  assert.match(t, /approve-policy/);
});

test("publication: state, PR url and CI", () => {
  const t = verbSummary(["publication", "1f282f69", "--json"], REAL.publication, NOW);
  assert.match(t, /publication pr_open/);
  assert.match(t, /dotfiles-mac: PR https:\/\/github\.com\/dev-owner\/dotfiles-mac\/pull\/1 · push done · CI unknown \(no checks/);
});

test("candidate: hash, checks pass/fail, review verdict", () => {
  const t = verbSummary(["run", "candidate", "1f282f69", "--json"], REAL.candidate, NOW);
  assert.match(t, /candidate sha256:605cf47e\S* · reviewed/);
  assert.match(t, /checks: 8 passed, 0 failed/);
  assert.match(t, /review: passed/);
  assert.match(t, /cost \$0\.07 of \$4\.00/);
});

test("home: per project readiness and active workflows", () => {
  const t = verbSummary(["home", "--json"], REAL.home, NOW);
  assert.match(t, /- pi-luuna-extension: ready \(baseline passed@843ea730\) · 0 active workflow\(s\)/);
  assert.match(t, /- dev-owner-brain: ready .* · 1 active workflow\(s\) · 6 ticket\(s\)/);
});

test("other verbs: top-level scalar fields and more:", () => {
  const t = summarize(["tickets", "show", "x", "--json"], { id: "ticket-1", title: "Fix it", state: "open", revision: 2, nested: { a: 1 } });
  assert.match(t, /title: Fix it/);
  assert.match(t, /revision: 2/);
  assert.doesNotMatch(t, /nested/);
  assert.match(t, /more: lu tickets show x --json$/);
});
