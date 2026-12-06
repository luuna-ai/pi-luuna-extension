/** resolveProjectId: lu projects + lu project <id>, matched by repository local_path; worktrees map to the main checkout. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { clearProjectCache, mainCheckout, resolveProjectId } from "../src/runtime-watch.ts";
import { scratchRepo } from "./helpers.ts";

function client(repoPath: string) {
  const calls: string[][] = [];
  const projects: Record<string, any> = {
    other: { project: { id: "other" }, repositories: [{ repository_id: "o", local_path: "/nowhere/else" }] },
    mine: { project: { id: "mine" }, repositories: [{ repository_id: "m", local_path: repoPath }] },
  };
  const c: any = {
    problem: undefined,
    run: async (args: string[]) => {
      calls.push(args);
      if (args[0] === "projects") return { ok: true, code: 0, json: [{ id: "other", name: "o" }, { id: "mine", name: "m" }], stdout: "", stderr: "" };
      if (args[0] === "project" && projects[args[1]!]) return { ok: true, code: 0, json: projects[args[1]!], stdout: "", stderr: "" };
      return { ok: false, code: 1, stdout: "", stderr: "" };
    },
  };
  return { c, calls };
}

test("resolves the project from a linked worktree and caches it", async () => {
  clearProjectCache();
  const { repo } = scratchRepo();
  const wt = join(repo, "..", "wt");
  execFileSync("git", ["worktree", "add", "-q", wt], { cwd: repo, stdio: "ignore" });
  assert.equal(await mainCheckout(wt), realpathSync(repo));
  const { c, calls } = client(repo);
  assert.equal(await resolveProjectId(c, wt), "mine");
  const n = calls.length;
  assert.equal(await resolveProjectId(c, wt), "mine");
  assert.equal(calls.length, n, "cached");
});

test("no match and no git give undefined, and failures are not cached", async () => {
  clearProjectCache();
  const { repo } = scratchRepo();
  const { c, calls } = client("/somewhere/else");
  assert.equal(await resolveProjectId(c, repo), undefined);
  const n = calls.length;
  await resolveProjectId(c, repo);
  assert.ok(calls.length > n);
  assert.equal(await mainCheckout("/"), undefined);
});
