import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { auditConfig, formatReport, isPointer, readable } from "../src/config.ts";
import { LU, scratchRepo } from "./helpers.ts";
import { runLu } from "../src/lu.ts";

const subjects = (r: ReturnType<typeof auditConfig>, severity: string) =>
  r.findings.filter((f) => f.severity === severity).map((f) => f.subject);

test("an empty repository is told how to start", () => {
  const { repo } = scratchRepo();
  const report = auditConfig(repo);
  assert.deepEqual(subjects(report, "warn"), ["AGENTS.md"]);
  assert.ok(report.findings.some((f) => f.fix === "lu tickets init"));
  assert.match(formatReport(report), /fix: lu tickets onboard/);
});

test("CLAUDE.md pointing at AGENTS.md with the Luuna section is clean", () => {
  const { repo } = scratchRepo();
  writeFileSync(join(repo, "AGENTS.md"), "# Rules\n\n<!-- luuna:start -->\nrun lu prime\n<!-- luuna:end -->\n");
  writeFileSync(join(repo, "CLAUDE.md"), "@AGENTS.md\n");
  const report = auditConfig(repo);
  assert.deepEqual(subjects(report, "warn"), []);
  assert.ok(subjects(report, "ok").includes("CLAUDE.md"));
  assert.ok(subjects(report, "ok").includes("AGENTS.md"));
});

test("two instruction files that both hold text are flagged as drift risk", () => {
  const { repo } = scratchRepo();
  writeFileSync(join(repo, "AGENTS.md"), "a\n");
  writeFileSync(join(repo, "CLAUDE.md"), "b\n<!-- luuna:start -->x<!-- luuna:end -->\n");
  const report = auditConfig(repo);
  assert.ok(report.findings.some((f) => f.subject === "CLAUDE.md" && /drift/.test(f.message)));
});

test("a pointer only counts outside Luuna blocks", () => {
  assert.equal(isPointer("<!-- luuna:start -->@AGENTS.md<!-- luuna:end -->", false), false);
  assert.equal(isPointer("See @AGENTS.md", false), true);
  assert.equal(isPointer("@../AGENTS.md", true), true);
  assert.equal(isPointer("@AGENTS.md", true), false);
});

test("a store without its union-merge line is flagged", () => {
  const { repo } = scratchRepo();
  mkdirSync(join(repo, ".luuna/missions"), { recursive: true });
  writeFileSync(join(repo, ".luuna/missions/config.yaml"), "project: x\n");
  const report = auditConfig(repo);
  const merge = report.findings.find((f) => f.subject === ".gitattributes");
  assert.equal(merge?.severity, "warn");
  assert.equal(merge?.fix, "lu tickets init");
});

test("stores lu creates pass the merge audit", { skip: !LU && "lu not found" }, async () => {
  const { repo } = scratchRepo();
  for (const g of ["tickets", "memory", "prompts", "intent"]) await runLu(LU!, [g, "init"], { cwd: repo });
  const report = auditConfig(repo);
  assert.equal(report.findings.find((f) => f.subject === ".gitattributes")?.severity, "ok");
  assert.ok(!report.findings.some((f) => f.subject.startsWith(".luuna/")));
});

test("read is limited to configuration files inside the repository", () => {
  const root = "/r";
  assert.equal(readable(root, "AGENTS.md"), "/r/AGENTS.md");
  assert.equal(readable(root, ".luuna/atlas/config.yaml"), "/r/.luuna/atlas/config.yaml");
  assert.equal(readable(root, ".luuna/missions/issues.jsonl"), undefined);
  assert.equal(readable(root, "../etc/passwd"), undefined);
  assert.equal(readable(root, ".env"), undefined);
});
