/** Bug 10 (dogfood pi-luuna-extension-0be7): a malformed or unknown verb gets the closest valid forms. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { closestUsages, RUNTIME_USAGE, usageProblem } from "../src/runtime-usage.ts";
import { runtimeRule } from "../src/runtime-client.ts";

test("the live mistakes name the real argument order", () => {
  const p = usageProblem(["approval-policy", "show", "pi-luuna-extension", "--json"])!;
  assert.match(p, /usage is `lu approval-policy <project>`; got 2 argument\(s\) \(show pi-luuna-extension\)/);
  assert.match(usageProblem(["baselines", "show", "dotfiles-mac"])!, /usage is `lu baselines <project>`/);
});

test("unknown verbs list the closest forms", () => {
  assert.match(usageProblem(["policy", "pi-luuna-extension"])!, /not an allowlisted runtime verb\. Closest valid forms: .*lu approval-policy <project>/);
  assert.match(usageProblem(["run", "watch", "1f282f69"])!, /lu run [a-z]+ <run>/);
  assert.equal(closestUsages(["follow", "1f282f69"])[0], "run follow <run>");
});

test("valid calls pass, including an omitted optional project", () => {
  for (const a of [["approval-policy", "p", "--json"], ["baselines", "--json"], ["baselines", "p", "--json"], ["run", "follow", "r1"], ["run", "artifact", "r", "log"], ["plan", "approve", "p1", "--hands-off"], ["home", "--json"], ["run", "list", "--json"]]) {
    assert.equal(usageProblem(a), undefined, a.join(" "));
  }
});

test("every usage form names an allowlisted verb", () => {
  for (const [k, u] of Object.entries(RUNTIME_USAGE)) {
    assert.ok(runtimeRule(k.split(" ")), k);
    assert.ok(u.startsWith(k), u);
  }
});
