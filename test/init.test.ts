/**
 * /luuna-init (src/init.ts): plan, apply and verify against a fake lu that edits a scratch
 * repository the way lu does, the command handler with fake Pi contexts (TUI, RPC, no UI), and
 * one end-to-end run against the real lu with an isolated HOME.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { auditConfig, CLAUDE_HOOKS, claudeHooks, SECTION_START, STORES, storeState, UNION_LINES } from "../src/config.ts";
import type { LuunaHost } from "../src/host.ts";
import {
  applyInit,
  askChoices,
  changedSetupPaths,
  DEFAULT_CHOICES,
  formatInitReport,
  inspectInit,
  planInit,
  executePlan,
  formatPlan,
  refusal,
  registerInit,
  runInit,
  type Runner,
} from "../src/init.ts";
import { type LuResult, runLu } from "../src/lu.ts";
import { LU, scratchRepo } from "./helpers.ts";

const ok = (stdout = ""): LuResult => ({ code: 0, stdout, stderr: "", timedOut: false });
const fail = (stderr: string, code = 1): LuResult => ({ code, stdout: "", stderr, timedOut: false });
const SECTION = "<!-- luuna:start -->\nRun lu prime.\n<!-- luuna:end -->\n";

/**
 * A stand-in for lu that changes the repository like the real verbs do (verified against lu on
 * 2026-12-05): init writes every merge line lu writes and only the missing ones; `lu prompts init`
 * refuses any existing .luuna/beacon/ and `lu intent init` an existing roots store, while tickets,
 * memory and intent init finish a half-created folder; onboard writes the section into AGENTS.md
 * when CLAUDE.md points at it and creates only CLAUDE.md when neither file exists.
 * `override` answers chosen words instead, e.g. to make one verb fail.
 */
function fakeLu(root: string, override: Record<string, LuResult> = {}) {
  const calls: string[] = [];
  const at = (p: string) => join(root, p);
  const read = (p: string) => (existsSync(at(p)) ? readFileSync(at(p), "utf8") : undefined);
  const addHooks = (setup: string) => {
    const current = read(".claude/settings.json");
    const json = current ? JSON.parse(current) : { hooks: {} };
    for (const h of CLAUDE_HOOKS.filter((h) => h.setup === setup || (setup === "lu memory setup claude" && h.command === "lu prime"))) {
      const list = (json.hooks[h.event] ??= []);
      if (!list.some((g: any) => g.hooks.some((x: any) => x.command === h.command))) list.push({ hooks: [{ type: "command", command: h.command }] });
    }
    mkdirSync(at(".claude"), { recursive: true });
    writeFileSync(at(".claude/settings.json"), JSON.stringify(json, null, 2));
  };
  const run: Runner = async (args) => {
    const words = args.join(" ");
    calls.push(words);
    if (override[words]) return override[words]!;
    const store = STORES.find((s) => s.group === args[0]);
    if (store && args[1] === "init") {
      const state = storeState(root, store.dir);
      if (store.dir === "beacon" && state !== "missing") return fail("Error: .luuna/beacon/ already exists");
      if (store.dir === "roots" && state === "present") return fail("error: already initialized", 5);
      mkdirSync(at(`.luuna/${store.dir}`), { recursive: true });
      writeFileSync(at(`.luuna/${store.dir}/config.yaml`), "x: 1\n");
      const attrs = read(".gitattributes") ?? "";
      const missing = UNION_LINES[store.dir]!.filter((l) => !attrs.includes(l));
      if (missing.length) appendFileSync(at(".gitattributes"), missing.map((l) => `${l}\n`).join(""));
      return ok("initialized");
    }
    if (args[1] === "onboard") {
      const claude = read("CLAUDE.md");
      const target = existsSync(at("AGENTS.md")) && (claude === undefined || claude.includes("@AGENTS.md")) ? "AGENTS.md" : "CLAUDE.md";
      const text = read(target) ?? "";
      if (!text.includes(SECTION_START)) writeFileSync(at(target), text + (text ? "\n" : "") + SECTION);
      return ok("onboarded");
    }
    if (words === "tickets setup claude" || words === "memory setup claude" || words === "intent setup claude --project") {
      addHooks(`lu ${words}`);
      return ok("installed");
    }
    if (words === "memory setup codex") {
      mkdirSync(at(".codex"), { recursive: true });
      writeFileSync(at(".codex/config.toml"), '[features]\ncodex_hooks = true\n[[hooks.SessionStart]]\n[[hooks.SessionStart.hooks]]\ncommand = "lu prime"\n');
      return ok("installed");
    }
    if (args[1] === "doctor") return ok("all passed");
    if (words === "prime") return existsSync(at(".luuna/missions")) ? ok("# Missions Quick Reference\n") : ok("");
    if (words === "intent prime --hook") return ok("# Project intent\n");
    if (words === "memory setup --check claude") return claudeHooks(root).missing.length ? fail("not installed") : ok("installed");
    if (words === "memory setup --check codex") return existsSync(at(".codex/config.toml")) ? ok("installed") : fail("not installed");
    return fail(`unexpected: lu ${words}`);
  };
  return { run, calls };
}

const files = (root: string) =>
  Object.fromEntries(
    ["AGENTS.md", "CLAUDE.md", ".gitattributes", ".claude/settings.json", ".codex/config.toml"].map((p) => [
      p,
      existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : undefined,
    ]),
  );

test("a new repository gets stores, agent instructions and Claude Code hooks by default, then is verified", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo);
  const report = await runInit(repo, DEFAULT_CHOICES, lu.run);
  const text = formatInitReport(report);
  assert.ok(report.ok, text);
  assert.deepEqual(lu.calls, [
    "tickets init",
    "memory init",
    "prompts init",
    "intent init",
    "tickets onboard",
    "memory onboard",
    "prompts onboard",
    "tickets setup claude",
    "memory setup claude",
    "intent setup claude --project",
    "tickets doctor",
    "memory doctor",
    "prompts doctor",
    "prime",
    "intent prime --hook",
    "memory setup --check claude",
  ]);
  // Codex reads AGENTS.md, so it is created first and CLAUDE.md only points at it.
  assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");
  assert.match(readFileSync(join(repo, "AGENTS.md"), "utf8"), /^# Agent instructions\n[\s\S]*<!-- luuna:start -->/);
  assert.ok(!existsSync(join(repo, ".codex")), "the Codex hook is off by default");
  assert.match(text, /^Luuna is set up in .*, and verified\./);
  assert.match(text, /Still to do by you:/);
  const paths = ".luuna/missions .luuna/atlas .luuna/beacon .luuna/roots AGENTS.md CLAUDE.md .gitattributes .claude/settings.json";
  assert.ok(text.includes(`git add -- ${paths} && git commit -m "Set up Luuna" -- ${paths}`), text);
  assert.match(text, /\/luuna-sync commits only the \.luuna\/ stores/);
  for (const line of Object.values(UNION_LINES).flat()) assert.ok(readFileSync(join(repo, ".gitattributes"), "utf8").includes(line));
  assert.match(text, /pi install -l git:github\.com\/luuna-ai\/pi-luuna-extension/);
  assert.ok(!report.plan.steps.some((s) => s.lu?.[0] === "pi" || /pi install/.test(s.label)), "init never registers Pi");
});

test("a second run creates no store, installs nothing again and changes no file", async () => {
  const { repo } = scratchRepo();
  await runInit(repo, DEFAULT_CHOICES, fakeLu(repo).run);
  const before = files(repo);
  const lu = fakeLu(repo);
  const report = await runInit(repo, DEFAULT_CHOICES, lu.run);
  assert.ok(report.ok, formatInitReport(report));
  assert.ok(!lu.calls.some((c) => c.endsWith(" init")), `re-ran init: ${lu.calls.join(", ")}`);
  assert.ok(!lu.calls.some((c) => c.includes("setup claude") || c.includes("setup codex")));
  assert.deepEqual(files(repo), before);
  assert.match(formatInitReport(report), /Already in place:[\s\S]*Claude Code hooks/);
  // Nothing changed in this run, but the setup was never committed: the commit step stays.
  const commit = report.pending.find((p) => p.includes("git commit"));
  assert.ok(commit?.includes('git commit -m "Set up Luuna" -- .luuna/missions .luuna/atlas .luuna/beacon .luuna/roots AGENTS.md CLAUDE.md .gitattributes .claude/settings.json'), commit);

  // Once committed, a rerun has nothing to commit, and an unrelated staged file is never named.
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "pipe" });
  git("add", "-A");
  git("commit", "-q", "-m", "Set up Luuna");
  writeFileSync(join(repo, "unrelated.txt"), "x\n");
  git("add", "unrelated.txt");
  const third = await runInit(repo, DEFAULT_CHOICES, fakeLu(repo).run);
  assert.ok(third.ok, formatInitReport(third));
  assert.ok(!third.pending.some((p) => p.includes("git commit")), third.pending.join("\n"));
});

test("git status output maps to the setup paths, renames and new files included", () => {
  const porcelain = ["?? .luuna/roots/config.yaml", " M AGENTS.md", "R  .claude/settings.json", "old-settings.json", "A  src/x.ts", "?? .claude/settings.local.json", ""].join("\0");
  assert.deepEqual(changedSetupPaths(porcelain), [".luuna/roots", "AGENTS.md", ".claude/settings.json"]);
});

test("existing instruction files keep their content; only a missing CLAUDE.md pointer is added", async () => {
  const both = scratchRepo().repo;
  writeFileSync(join(both, "AGENTS.md"), "# Mine\nkeep this\n");
  writeFileSync(join(both, "CLAUDE.md"), "# Claude\nmy own text\n");
  const plan = planInit(inspectInit(both));
  assert.ok(!plan.steps.some((s) => s.file), "no file is created when both exist");
  await runInit(both, DEFAULT_CHOICES, fakeLu(both).run);
  assert.match(readFileSync(join(both, "AGENTS.md"), "utf8"), /^# Mine\nkeep this\n/);
  assert.match(readFileSync(join(both, "CLAUDE.md"), "utf8"), /^# Claude\nmy own text\n/);

  const agentsOnly = scratchRepo().repo;
  writeFileSync(join(agentsOnly, "AGENTS.md"), "# Mine\nkeep this\n");
  const steps = planInit(inspectInit(agentsOnly)).steps.filter((s) => s.file);
  assert.deepEqual(steps.map((s) => [s.file!.path, s.file!.mode]), [["CLAUDE.md", "create"]]);
  const report = await runInit(agentsOnly, DEFAULT_CHOICES, fakeLu(agentsOnly).run);
  assert.ok(report.ok, formatInitReport(report));
  assert.equal(readFileSync(join(agentsOnly, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");
  assert.match(readFileSync(join(agentsOnly, "AGENTS.md"), "utf8"), /^# Mine\nkeep this\n\n<!-- luuna:start -->/);
});

test("existing stores are never re-initialized; their missing merge rules are restored", () => {
  const { repo } = scratchRepo();
  for (const dir of ["missions", "beacon", "roots"]) {
    mkdirSync(join(repo, ".luuna", dir), { recursive: true });
    writeFileSync(join(repo, ".luuna", dir, "config.yaml"), "x: 1\n");
  }
  writeFileSync(join(repo, ".gitattributes"), `${UNION_LINES.roots![0]}\n${UNION_LINES.beacon![0]}\n`);
  const plan = planInit(inspectInit(repo));
  const runs = plan.steps.filter((s) => s.lu).map((s) => s.lu!.join(" "));
  assert.ok(runs.includes("memory init"), "the missing store is created");
  assert.ok(runs.includes("tickets init"), "re-running lu tickets init restores its merge lines");
  assert.ok(!runs.includes("prompts init") && !runs.includes("intent init"), "lu prompts/intent init fail on an existing store");
  const append = plan.steps.find((s) => s.file?.path === ".gitattributes");
  assert.deepEqual(append?.file, { path: ".gitattributes", content: `${UNION_LINES.beacon![1]}\n${UNION_LINES.beacon![2]}\n`, mode: "append" });
});

test("applyInit appends only the merge lines still missing, so no line is ever written twice", async () => {
  const { repo } = scratchRepo();
  mkdirSync(join(repo, ".luuna/beacon"), { recursive: true });
  writeFileSync(join(repo, ".luuna/beacon/config.yaml"), "x: 1\n");
  writeFileSync(join(repo, ".gitattributes"), `*.png binary\n${UNION_LINES.beacon![0]}`); // no final newline
  const plan = planInit(inspectInit(repo));
  // Another tool adds one of the lines between planning and applying.
  appendFileSync(join(repo, ".gitattributes"), `\n${UNION_LINES.beacon![2]}\n`);
  const outcomes = await applyInit({ ...plan, steps: plan.steps.filter((s) => s.file?.path === ".gitattributes") }, fakeLu(repo).run);
  assert.ok(outcomes.every((o) => o.ok));
  const lines = readFileSync(join(repo, ".gitattributes"), "utf8").split("\n").filter(Boolean);
  assert.deepEqual(lines, ["*.png binary", ...UNION_LINES.beacon!.slice(0, 1), UNION_LINES.beacon![2]!, UNION_LINES.beacon![1]!]);

  const report = await runInit(repo, DEFAULT_CHOICES, fakeLu(repo).run);
  assert.ok(report.ok, formatInitReport(report));
  const after = readFileSync(join(repo, ".gitattributes"), "utf8").split("\n").filter(Boolean);
  for (const line of Object.values(UNION_LINES).flat()) assert.equal(after.filter((l) => l === line).length, 1, line);
});

test("a half-created store is finished where lu can, and named as an exact manual step where it cannot", async () => {
  const { repo } = scratchRepo();
  mkdirSync(join(repo, ".luuna/roots"), { recursive: true }); // lu intent init finishes an empty folder
  mkdirSync(join(repo, ".luuna/beacon"), { recursive: true }); // lu prompts init refuses it
  writeFileSync(join(repo, ".luuna/beacon/stray.jsonl"), "{}\n");
  const state = inspectInit(repo);
  assert.deepEqual(state.stores.map((s) => s.state), ["missing", "missing", "partial", "partial"]);
  const plan = planInit(state);
  const runs = plan.steps.filter((s) => s.lu).map((s) => s.lu!.join(" "));
  assert.ok(runs.includes("intent init"));
  assert.ok(!runs.includes("prompts init") && !runs.includes("prompts onboard"), runs.join(", "));
  assert.match(plan.manual[0]!, /mv \.luuna\/beacon \.luuna\/beacon\.partial && lu prompts init/);
  assert.match(formatPlan(plan), /Needs you \(not done here\):[\s\S]*beacon\.partial/);

  const lu = fakeLu(repo);
  const report = await executePlan(plan, lu.run);
  const text = formatInitReport(report);
  assert.equal(report.ok, false);
  assert.ok(!lu.calls.includes("prompts init"));
  assert.match(text, /✗ The prompts store exists \(\.luuna\/beacon\/config\.yaml\)/);
  assert.equal(report.pending[0], plan.manual[0]);
  assert.ok(!report.pending.some((p) => /run \/luuna-init again: it only redoes/.test(p)), "no endless 'run it again' without a fix");
  assert.equal(storeState(repo, "roots"), "present");
  const commit = report.pending.find((p) => p.includes("git commit")) ?? "";
  assert.ok(commit.includes(".luuna/roots") && !commit.includes(".luuna/beacon"), "a half-created store is never suggested for a commit");
});

test("stores alone are not a working setup: missing context or a failed onboard is reported as a failure", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo, {
    "tickets onboard": fail("could not write AGENTS.md"),
    "memory onboard": fail("could not write AGENTS.md"),
    "prompts onboard": fail("could not write AGENTS.md"),
    prime: ok(""),
  });
  const report = await runInit(repo, DEFAULT_CHOICES, lu.run);
  const text = formatInitReport(report);
  assert.equal(report.ok, false);
  for (const s of STORES) assert.ok(existsSync(join(repo, ".luuna", s.dir)), `${s.dir} was created`);
  assert.match(text, /^Luuna setup in .* is NOT complete: \d+ items failed\./);
  assert.match(text, /Failed:[\s\S]*lu tickets onboard[\s\S]*could not write AGENTS\.md/);
  assert.match(text, /Failed:[\s\S]*lu prime prints the session context[\s\S]*printed nothing/);
  assert.match(text, /Failed:[\s\S]*configuration audit[\s\S]*no Luuna section/);
  assert.match(report.pending[0]!, /Fix the failed items above, then run \/luuna-init again/);
});

test("a failed hook step is reported with lu's output and the rest still runs", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo, { "intent setup claude --project": fail("boom: settings locked") });
  const report = await runInit(repo, DEFAULT_CHOICES, lu.run);
  const text = formatInitReport(report);
  assert.equal(report.ok, false);
  assert.match(text, /✗ Install Claude Code hooks \(lu intent setup claude --project\)\n\s+boom: settings locked/);
  assert.ok(lu.calls.includes("prime"), "verification still runs");
  assert.match(text, /Done:[\s\S]*✓ Create the tickets store/);
});

test("the Codex hook is installed and checked only when chosen", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo);
  const report = await runInit(repo, { claudeHooks: false, codexHook: true }, lu.run);
  assert.ok(report.ok, formatInitReport(report));
  assert.ok(lu.calls.includes("memory setup codex") && lu.calls.includes("memory setup --check codex"));
  assert.ok(!lu.calls.some((c) => c.includes("claude")), "Claude Code hooks were declined");
  assert.ok(existsSync(join(repo, ".codex/config.toml")));
});

test("the dialogs default to Claude Code hooks on and Codex off, and cancelling stops", async () => {
  const state = inspectInit(scratchRepo().repo);
  const titles: string[] = [];
  const first = { select: async (title: string, options: string[]) => (titles.push(title), options[0]) };
  assert.deepEqual(await askChoices(first, state), { claudeHooks: true, codexHook: false });
  assert.match(titles[0]!, /Claude Code hooks/);
  assert.match(titles[1]!, /Codex hook/);
  const last = { select: async (_t: string, options: string[]) => options[options.length - 1] };
  assert.deepEqual(await askChoices(last, state), { claudeHooks: false, codexHook: true });
  assert.equal(await askChoices({ select: async () => undefined }, state), undefined);
});

// --- The /luuna-init command, with fake Pi contexts --------------------------------------------

function command(host: Partial<LuunaHost>) {
  let handler: ((args: string, ctx: any) => Promise<void>) | undefined;
  const pi: any = { registerCommand: (name: string, c: any) => name === "luuna-init" && (handler = c.handler) };
  let refreshed = 0;
  registerInit(pi, {
    bin: () => "lu",
    problem: () => undefined,
    blocked: () => undefined,
    agentName: () => "agent:pi",
    refresh: async () => void refreshed++,
    ...host,
  } as LuunaHost);
  return { handler: handler!, refreshed: () => refreshed };
}

function ui(answers: { select?: (options: string[]) => string | undefined; confirm?: boolean } = {}) {
  const notes: { text: string; level?: string }[] = [];
  const dialogs: string[] = [];
  return {
    notes,
    dialogs,
    ui: {
      notify: (text: string, level?: string) => notes.push({ text, level }),
      // Answer on a later tick, like an RPC host replying to extension_ui_request.
      select: (title: string, options: string[]) =>
        new Promise((r) => setImmediate(() => (dialogs.push(title), r(answers.select ? answers.select(options) : options[0])))),
      confirm: (title: string) => new Promise((r) => setImmediate(() => (dialogs.push(title), r(answers.confirm ?? true)))),
      custom: () => {
        throw new Error("custom UI is not available in RPC mode");
      },
    },
  };
}

test("/luuna-init in RPC mode asks through dialogs, applies, verifies and reloads the context", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo);
  const c = command({ root: async () => repo, run: async (_ctx, args) => lu.run(args) });
  const u = ui();
  await c.handler("", { cwd: repo, mode: "rpc", hasUI: true, signal: undefined, ui: u.ui });
  assert.equal(u.dialogs.length, 3, u.dialogs.join("\n"));
  assert.equal(u.dialogs[2], "Set up Luuna here?");
  assert.equal(c.refreshed(), 1);
  assert.match(u.notes.at(-1)!.text, /Luuna is set up in .*, and verified\./);
  assert.equal(u.notes.at(-1)!.level, "info");
});

test("/luuna-init changes nothing when the plan is declined or a dialog is cancelled", async () => {
  for (const answers of [{ confirm: false }, { select: () => undefined }]) {
    const { repo } = scratchRepo();
    const lu = fakeLu(repo);
    const c = command({ root: async () => repo, run: async (_ctx, args) => lu.run(args) });
    const u = ui(answers);
    await c.handler("", { cwd: repo, mode: "tui", hasUI: true, signal: undefined, ui: u.ui });
    assert.deepEqual(lu.calls, []);
    assert.deepEqual(readdirSync(repo).filter((f) => f !== ".git"), []);
    assert.match(u.notes.at(-1)!.text, /cancelled; nothing changed/);
  }
});

test("/luuna-init without a UI refuses and names the commands instead of acting", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo);
  const c = command({ root: async () => repo, run: async (_ctx, args) => lu.run(args) });
  const u = ui();
  const written: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((chunk: string) => (written.push(String(chunk)), true)) as typeof process.stderr.write;
  try {
    await c.handler("", { cwd: repo, mode: "print", hasUI: false, signal: undefined, ui: u.ui });
  } finally {
    process.stderr.write = original;
  }
  assert.deepEqual(lu.calls, []);
  assert.deepEqual(u.dialogs, []);
  const text = written.join("");
  for (const cmd of ["lu tickets init", "lu intent init", "printf '# Agent instructions\\n' > AGENTS.md", "printf '@AGENTS.md\\n' > CLAUDE.md", "lu tickets onboard", "lu tickets setup claude", "lu intent setup claude --project", "lu memory setup codex"]) {
    assert.ok(text.includes(cmd), `refusal names ${cmd}:\n${text}`);
  }
  assert.equal(refusal(inspectInit(repo)) + "\n", text);
});

test("/luuna-init does nothing when the host is blocked (untrusted project, no lu)", async () => {
  const { repo } = scratchRepo();
  const lu = fakeLu(repo);
  const c = command({ root: async () => repo, run: async (_ctx, args) => lu.run(args), blocked: () => "trust this project first" });
  const u = ui();
  await c.handler("", { cwd: repo, mode: "tui", hasUI: true, signal: undefined, ui: u.ui });
  assert.deepEqual(u.dialogs, []);
  assert.deepEqual(lu.calls, []);
  assert.match(u.notes[0]!.text, /trust this project first/);
});

// --- Real lu --------------------------------------------------------------------------------------

/** Regular files under a folder (empty cache folders lu may create do not count). */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

/**
 * A runner on the real lu for a scratch repository, with HOME pointed at an empty folder for the
 * rest of the test (LU was resolved at import, before HOME changed). Like host.run, it refuses any
 * verb that is not local, so the runtime is never started. Undefined when lu cannot run like this.
 */
async function realRunner(t: { after: (fn: () => void) => void }, repo: string, home: string) {
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    process.env.HOME = oldHome;
  });
  const local = async (args: readonly string[]) => (await runLu(LU!, ["--component-verb", ...args.slice(0, 2)], { cwd: repo, timeoutMs: 15_000 })).code === 0;
  if (!(await local(["tickets", "ready"]))) return undefined;
  const refused: string[] = [];
  const run: Runner = async (args) => {
    if (!(await local(args))) {
      refused.push(args.join(" "));
      return fail("runtime verb refused", 126);
    }
    return runLu(LU!, args, { cwd: repo, agent: "agent:pi", timeoutMs: 60_000 });
  };
  return { run, refused };
}

const NO_ISOLATED_HOME = "lu does not run with an isolated HOME; set LU_BIN to the native lu client";

test("real lu: /luuna-init sets a scratch repository up, verifies it, and a rerun changes nothing", { skip: !LU && "lu not found" }, async (t) => {
  const { repo, home } = scratchRepo();
  // The setup verbs must only write inside the repository; anything aimed at HOME lands there instead.
  const real = await realRunner(t, repo, home);
  if (!real) return t.skip(NO_ISOLATED_HOME);
  const { run, refused } = real;
  const c = command({ root: async () => repo, run: async (_ctx, args) => run(args) });
  const u = ui();
  await c.handler("", { cwd: repo, mode: "tui", hasUI: true, signal: undefined, ui: u.ui });
  const first = u.notes.at(-1)!.text;
  assert.deepEqual(refused, []);
  assert.match(first, /^Luuna is set up in .*, and verified\./, first);

  assert.equal(readFileSync(join(repo, "CLAUDE.md"), "utf8"), "@AGENTS.md\n");
  assert.ok(readFileSync(join(repo, "AGENTS.md"), "utf8").includes(SECTION_START));
  assert.deepEqual(claudeHooks(repo).missing, [], "every Claude Code hook the audit expects is what lu installed");
  assert.ok(!existsSync(join(repo, ".codex")));
  const audit = auditConfig(repo);
  assert.deepEqual(audit.findings.filter((f) => f.severity === "warn"), []);
  assert.equal(audit.findings.find((f) => f.subject === ".claude/settings.json")?.severity, "ok");

  // A second run on the same repository: no store init (lu prompts/intent init would fail), no change.
  const before = files(repo);
  const report = await runInit(repo, DEFAULT_CHOICES, run);
  assert.ok(report.ok, formatInitReport(report));
  assert.ok(!report.plan.steps.some((s) => s.lu?.[1] === "init"));
  assert.deepEqual(files(repo), before);

  // Nothing written to HOME: no hooks, no settings, no runtime files.
  assert.deepEqual(filesUnder(home), []);
  for (const dir of [".claude", ".codex", ".pi"]) assert.ok(!existsSync(join(home, dir)), `${dir} in HOME`);
});

test("real lu: an existing setup missing merge lines and a half-created intent store is repaired", { skip: !LU && "lu not found" }, async (t) => {
  const { repo, home } = scratchRepo();
  const real = await realRunner(t, repo, home);
  if (!real) return t.skip(NO_ISOLATED_HOME);
  for (const g of ["tickets", "memory", "prompts"]) assert.equal((await real.run([g, "init"])).code, 0);
  mkdirSync(join(repo, ".luuna/roots")); // half-created: lu intent init finishes an empty folder
  // Keep only the first missions line and the atlas line, the way an older lu or a bad merge leaves it.
  writeFileSync(join(repo, ".gitattributes"), `${UNION_LINES.missions![0]}\n${UNION_LINES.atlas![0]}\n`);
  const before = auditConfig(repo).findings.filter((f) => f.severity === "warn").map((f) => f.fix);
  assert.ok(before.includes("lu tickets init") && before.some((f) => f?.includes("schemas.jsonl")), before.join("\n"));

  const report = await runInit(repo, DEFAULT_CHOICES, real.run);
  assert.ok(report.ok, formatInitReport(report));
  assert.deepEqual(real.refused, []);
  const runs = report.plan.steps.filter((s) => s.lu).map((s) => s.lu!.join(" "));
  assert.ok(runs.includes("tickets init") && runs.includes("intent init") && !runs.includes("prompts init"), runs.join(", "));
  const lines = readFileSync(join(repo, ".gitattributes"), "utf8").split("\n").filter(Boolean);
  for (const line of Object.values(UNION_LINES).flat()) assert.equal(lines.filter((l) => l === line).length, 1, `${line} in\n${lines.join("\n")}`);
  assert.deepEqual(auditConfig(repo).findings.filter((f) => f.severity === "warn"), []);
  assert.ok(report.pending.some((p) => p.includes('git commit -m "Set up Luuna" -- .luuna/missions')), report.pending.join("\n"));

  const again = await runInit(repo, DEFAULT_CHOICES, real.run);
  assert.ok(again.ok, formatInitReport(again));
  assert.ok(!again.plan.steps.some((s) => s.lu?.[1] === "init" || s.file), "nothing left to repair");
  assert.deepEqual(filesUnder(home), []);
});
