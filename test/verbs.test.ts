import { test } from "node:test";
import assert from "node:assert/strict";
import { runLu } from "../src/lu.ts";
import { GROUPS, VERBS } from "../src/verbs.ts";
import { LU, scratchRepo } from "./helpers.ts";

test("every verb the model can call is a local lu verb (never the runtime)", { skip: !LU && "lu not found" }, async () => {
  const { repo } = scratchRepo();
  for (const g of GROUPS) {
    for (const v of Object.keys(VERBS[g])) {
      const r = await runLu(LU!, ["--component-verb", g, v], { cwd: repo });
      assert.equal(r.code, 0, `lu ${g} ${v} is not a local verb`);
    }
  }
});

test("runtime verbs are refused by the probe", { skip: !LU && "lu not found" }, async () => {
  const { repo } = scratchRepo();
  for (const words of [["plan", "list"], ["run", "show"], ["tickets", "list"], ["repos", "list"], ["explore", "start"]]) {
    const r = await runLu(LU!, ["--component-verb", ...words], { cwd: repo });
    assert.notEqual(r.code, 0, `lu ${words.join(" ")} should need the runtime`);
  }
});
