import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  auditConfig,
  CLAUDE_SETUP,
  claudeHooks,
  CODEX_SETUP,
  formatReport,
  isLocalSource,
  isPointer,
  mergeFix,
  missingMergeLines,
  readable,
  storeState,
  UNION_LINES,
} from "../src/config.ts";
import { LU, scratchRepo } from "./helpers.ts";
import { runLu } from "../src/lu.ts";

const subjects = (r: ReturnType<typeof auditConfig>, severity: string) =>
  r.findings.filter((f) => f.severity === severity).map((f) => f.subject);

test("an empty repository is told how to start", () => {
  const { repo } = scratchRepo();
  const report = auditConfig(repo);
  assert.deepEqual(subjects(report, "warn"), ["AGENTS.md"]);
  assert.ok(report.findings.some((f) => f.fix === "lu tickets init"));
  // lu tickets onboard alone would create only CLAUDE.md, which Codex and Pi do not read.
  assert.match(formatReport(report), /fix: printf '# Agent instructions\\n' > AGENTS\.md && printf '@AGENTS\.md\\n' > CLAUDE\.md && lu tickets onboard/);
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

/** A repository whose four stores exist (config.yaml and merge lines), for the integration findings. */
function storesRepo(): string {
  const { repo } = scratchRepo();
  for (const dir of ["missions", "atlas", "beacon", "roots"]) {
    mkdirSync(join(repo, ".luuna", dir), { recursive: true });
    writeFileSync(join(repo, ".luuna", dir, "config.yaml"), "x: 1\n");
  }
  writeFileSync(join(repo, ".gitattributes"), Object.values(UNION_LINES).flat().join("\n") + "\n");
  writeFileSync(join(repo, "AGENTS.md"), "# Rules\n\n<!-- luuna:start -->\nrun lu prime\n<!-- luuna:end -->\n");
  writeFileSync(join(repo, "CLAUDE.md"), "@AGENTS.md\n");
  return repo;
}

const settings = (...commands: [string, string][]) =>
  JSON.stringify({ hooks: Object.fromEntries(["SessionStart", "PreToolUse"].map((e) => [e, commands.filter(([ev]) => ev === e).map(([, command]) => ({ hooks: [{ type: "command", command }] }))])) });

const finding = (r: ReturnType<typeof auditConfig>, subject: string) => r.findings.filter((f) => f.subject === subject);

test("Claude Code hooks: nothing said without .claude/, a note with the fix when it exists, ok when all are installed", () => {
  const repo = storesRepo();
  assert.deepEqual(finding(auditConfig(repo), ".claude/settings.json"), []);

  mkdirSync(join(repo, ".claude"));
  const none = finding(auditConfig(repo), ".claude/settings.json");
  assert.equal(none.length, 1);
  assert.equal(none[0]!.severity, "info");
  assert.equal(none[0]!.fix, CLAUDE_SETUP.join(" && "));

  writeFileSync(join(repo, ".claude/settings.json"), settings(["SessionStart", "lu prime"], ["PreToolUse", "lu tickets guard"]));
  const partial = finding(auditConfig(repo), ".claude/settings.json");
  assert.equal(partial[0]!.severity, "info");
  assert.equal(partial[0]!.fix, "lu memory setup claude && lu intent setup claude --project");
  assert.match(partial[0]!.message, /lu memory hook/);
  assert.doesNotMatch(partial[0]!.message, /lu tickets guard/);

  writeFileSync(
    join(repo, ".claude/settings.json"),
    settings(
      ["SessionStart", "lu prime"],
      ["SessionStart", "/usr/local/bin/lu intent prime --hook"],
      ["PreToolUse", "lu tickets guard"],
      ["PreToolUse", "lu  memory hook"],
      ["PreToolUse", "lu intent guard"],
    ),
  );
  assert.equal(finding(auditConfig(repo), ".claude/settings.json")[0]!.severity, "ok");
  assert.deepEqual(claudeHooks(repo).missing, []);

  writeFileSync(join(repo, ".claude/settings.json"), "{ not json");
  assert.equal(finding(auditConfig(repo), ".claude/settings.json")[0]!.severity, "warn");
});

test("Claude Code hooks are only expected for the stores that exist", () => {
  const { repo } = scratchRepo();
  mkdirSync(join(repo, ".luuna/atlas"), { recursive: true });
  mkdirSync(join(repo, ".luuna/missions"), { recursive: true }); // no config.yaml: not a store yet
  writeFileSync(join(repo, ".luuna/atlas/config.yaml"), "x: 1\n");
  const status = claudeHooks(repo);
  assert.deepEqual(status.expected.map((h) => h.command), ["lu prime", "lu memory hook"]);
  assert.deepEqual(status.fixes, ["lu memory setup claude"]);
});

test("Codex hook: a note when .codex/ exists without it, ok when installed", () => {
  const repo = storesRepo();
  assert.deepEqual(finding(auditConfig(repo), ".codex/config.toml"), []);
  mkdirSync(join(repo, ".codex"));
  writeFileSync(join(repo, ".codex/config.toml"), 'model = "x"\n');
  const missing = finding(auditConfig(repo), ".codex/config.toml");
  assert.equal(missing[0]!.severity, "info");
  assert.equal(missing[0]!.fix, CODEX_SETUP);
  writeFileSync(
    join(repo, ".codex/config.toml"),
    '[features]\ncodex_hooks = true\n\n[[hooks.SessionStart]]\n\n[[hooks.SessionStart.hooks]]\ntype = "command"\ncommand = "lu prime"\n',
  );
  assert.equal(finding(auditConfig(repo), ".codex/config.toml")[0]!.severity, "ok");
});

test("Pi: a project registration by local path is flagged, the git source is fine", () => {
  const repo = storesRepo();
  mkdirSync(join(repo, ".pi"));
  writeFileSync(join(repo, ".pi/settings.json"), JSON.stringify({ packages: ["../../github/luuna/pi-luuna-extension", "npm:other"] }));
  const local = finding(auditConfig(repo), ".pi/settings.json");
  assert.equal(local.length, 1);
  assert.equal(local[0]!.severity, "info");
  assert.match(local[0]!.fix!, /pi install -l git:github\.com\/luuna-ai\/pi-luuna-extension/);
  writeFileSync(join(repo, ".pi/settings.json"), JSON.stringify({ packages: [{ source: "git:github.com/luuna-ai/pi-luuna-extension" }] }));
  assert.equal(finding(auditConfig(repo), ".pi/settings.json")[0]!.severity, "ok");
  assert.equal(isLocalSource("/Users/me/pi-luuna-extension"), true);
  assert.equal(isLocalSource("npm:pi-luuna-extension"), false);
});

test("a fully set-up repository has no warnings", () => {
  const repo = storesRepo();
  assert.deepEqual(subjects(auditConfig(repo), "warn"), []);
});

test("missing merge lines name a fix that works on an existing store", () => {
  const repo = storesRepo();
  writeFileSync(join(repo, ".gitattributes"), "");
  const fixes = auditConfig(repo).findings.filter((f) => f.subject === ".gitattributes").map((f) => f.fix);
  // lu prompts init and lu intent init refuse an existing store (exit 1 and 5), so those lines are appended.
  assert.deepEqual(fixes, [
    "lu tickets init",
    "lu memory init",
    "printf '.luuna/beacon/prompts.jsonl merge=union\\n.luuna/beacon/schemas.jsonl merge=union\\n.luuna/beacon/artifacts.jsonl merge=union\\n' >> .gitattributes",
    "printf '.luuna/roots/*.jsonl merge=union\\n' >> .gitattributes",
  ]);
  assert.equal(mergeFix("beacon", ["a", "b"]), "printf 'a\\nb\\n' >> .gitattributes");
});

test("every merge line lu writes is checked, line by line", () => {
  const repo = storesRepo();
  const all = Object.values(UNION_LINES).flat();
  assert.equal(all.length, 8, "lu writes 3 missions, 1 atlas, 3 beacon and 1 roots line");
  const without = (...drop: string[]) => all.filter((l) => !drop.some((d) => l.includes(d)));
  writeFileSync(join(repo, ".gitattributes"), without("plans.jsonl", "schemas.jsonl").map((l) => l.replace(" ", "   ")).join("\n") + "\n");
  const merge = auditConfig(repo).findings.filter((f) => f.subject === ".gitattributes");
  assert.deepEqual(merge.map((f) => [f.severity, f.fix]), [
    ["warn", "lu tickets init"],
    ["warn", "printf '.luuna/beacon/schemas.jsonl merge=union\\n' >> .gitattributes"],
  ]);
  assert.match(merge[0]!.message, /plans\.jsonl/);
  // A line that only appears inside a longer one does not count.
  assert.deepEqual(missingMergeLines("# .luuna/roots/*.jsonl merge=union is set elsewhere\n", "roots"), [".luuna/roots/*.jsonl merge=union"]);
});

test("a half-created store (folder without config.yaml) is a problem whose fix works", () => {
  const repo = storesRepo();
  for (const dir of ["beacon", "roots"]) rmSync(join(repo, ".luuna", dir, "config.yaml"));
  const report = auditConfig(repo);
  const beacon = report.findings.find((f) => f.subject === ".luuna/beacon");
  const roots = report.findings.find((f) => f.subject === ".luuna/roots");
  assert.equal(beacon?.severity, "warn");
  // lu prompts init exits 1 on any existing .luuna/beacon/.
  assert.equal(beacon?.fix, "mv .luuna/beacon .luuna/beacon.partial && lu prompts init");
  assert.equal(roots?.severity, "warn");
  assert.equal(roots?.fix, "lu intent init");
  assert.equal(storeState(repo, "beacon"), "partial");
  assert.equal(storeState(repo, "missions"), "present");
  assert.equal(storeState(repo, "nope"), "missing");
});

test("read is limited to configuration files inside the repository", () => {
  const root = "/r";
  assert.equal(readable(root, "AGENTS.md"), "/r/AGENTS.md");
  assert.equal(readable(root, ".luuna/atlas/config.yaml"), "/r/.luuna/atlas/config.yaml");
  assert.equal(readable(root, ".luuna/missions/issues.jsonl"), undefined);
  assert.equal(readable(root, "../etc/passwd"), undefined);
  assert.equal(readable(root, ".env"), undefined);
});
