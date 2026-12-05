import { test } from "node:test";
import assert from "node:assert/strict";
import { harmless, luCalls } from "../src/bash.ts";

test("finds lu calls in each command segment", () => {
  assert.deepEqual(luCalls("lu tickets ready --json"), [["tickets", "ready", "--json"]]);
  assert.deepEqual(luCalls("cd x && lu plan list; echo ok | lu run show 3"), [["plan", "list"], ["run", "show", "3"]]);
  assert.deepEqual(luCalls("FOO=1 env /usr/local/bin/lu repos list"), [["repos", "list"]]);
  assert.deepEqual(luCalls('echo "$(lu explore start)"'), [["explore", "start"]]);
  // Quotes are not understood across separators: this errs on the side of blocking.
  assert.deepEqual(luCalls("lu tickets new-issue --title 'a; lu plan list'"), [["tickets", "new-issue", "--title", "'a"], ["plan", "list'"]]);
  assert.deepEqual(luCalls("ls -la; cat lu.txt; git lu"), []);
});

test("help pages and prime are always fine", () => {
  assert.ok(harmless([]));
  assert.ok(harmless(["plan", "--help"]));
  assert.ok(harmless(["prime"]));
  assert.ok(!harmless(["plan", "list"]));
});
