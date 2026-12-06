/**
 * src/autonomy.ts and the autonomy part of src/settings.ts: levels and aliases, project files that
 * may only lower, each cap, spend, the pause, the failure streak, quiet hours, the change log, and
 * runtime-owned detection (a stub `lu`; never the real runtime).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  autonomyPaths, costOf, createAutonomy, decide, detectRuntimeAutonomy, helpHasAutonomy, inQuietHours, logChanges, summarise, type GateFacts,
} from "../src/autonomy.ts";
import { DEFAULT_AUTONOMY, loadSettings } from "../src/settings.ts";

const oldAgentDir = process.env.PI_CODING_AGENT_DIR;
test.after(() => {
  if (oldAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = oldAgentDir;
});

function setup(opts: { global?: unknown; project?: unknown } = {}) {
  const base = mkdtempSync(join(tmpdir(), "pi-luuna-autonomy-"));
  const agentDir = join(base, "agent");
  const cwd = join(base, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  process.env.PI_CODING_AGENT_DIR = agentDir;
  if (opts.global !== undefined) writeFileSync(join(agentDir, "luuna.json"), JSON.stringify(opts.global));
  if (opts.project !== undefined) writeFileSync(join(cwd, ".pi", "luuna.json"), JSON.stringify(opts.project));
  const ctx: any = { cwd, hasUI: true, isProjectTrusted: () => true, signal: undefined, ui: { notify: (t: string) => notes.push(t) } };
  const notes: string[] = [];
  return { ctx, agentDir, cwd, notes };
}

const facts = (over: Partial<GateFacts> = {}): GateFacts => ({ level: "run", caps: { ...DEFAULT_AUTONOMY }, streak: 0, ...over });

test("levels: off and ask are read-only, propose may adopt/scout/plan, run drives", () => {
  for (const level of ["off", "ask"] as const) {
    assert.ok("ok" in decide(["run", "list"], facts({ level })));
    const r = decide(["scout", "t-1"], facts({ level }));
    assert.ok("refuse" in r && new RegExp(`"${level}"`).test(r.reason));
  }
  const p = facts({ level: "propose" });
  assert.ok("ok" in decide(["tickets", "adopt", "x"], p));
  assert.ok("ok" in decide(["scout", "t-1"], p));
  assert.ok("ok" in decide(["plan", "create", "t-1"], p));
  assert.ok("ok" in decide(["plan", "approve", "p-1"], p), "plan approve goes to the owner's dialog");
  assert.ok("refuse" in decide(["approve-policy", "p-1"], p));
  assert.ok("refuse" in decide(["run", "validate", "r-1"], p));
  assert.ok("ok" in decide(["approve-policy", "p-1"], facts()));
});

test("settings: aliases full/supervised, object form, project may only lower, caps are global only", () => {
  let s = setup({ global: { autonomy: "supervised" } });
  let r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.level, "propose");
  assert.equal(r.settings.autonomy, "supervised");
  s = setup({ global: { autonomy: "full" } });
  assert.equal(loadSettings(s.ctx).autonomy!.level, "run");

  s = setup({
    global: { autonomy: { level: "propose", projects: { demo: "ask" }, max_cycles_per_ticket: 2, max_concurrent: 2, daily_spend_cap: 5, digest: "daily", quiet_hours: "22:00-07:00" } },
    project: { autonomy: { level: "run", max_concurrent: 4 } },
  });
  r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.level, "propose", "a project file cannot raise the level");
  assert.equal(r.autonomy!.max_concurrent, 2, "caps are global only");
  assert.deepEqual(r.autonomy!.projects, { demo: "ask" });
  assert.equal(r.autonomy!.daily_spend_cap, 5);
  assert.equal(r.autonomy!.quiet_hours, "22:00-07:00");
  const text = r.diagnostics.join("\n");
  assert.match(text, /may only lower/);
  assert.match(text, /autonomy\.max_concurrent ignored/);

  s = setup({ global: { autonomy: "run" }, project: { autonomy: "ask" } });
  r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.level, "ask", "a project file may lower");
  assert.equal(r.settings.autonomy, "supervised");

  s = setup({ global: { autonomy: { max_cycles_per_ticket: 9, quiet_hours: "25:00-01:00", level: "bogus" } } });
  r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.max_cycles_per_ticket, 3);
  assert.equal(r.autonomy!.quiet_hours, null);
  assert.equal(r.autonomy!.level, "run");
  assert.equal(r.diagnostics.length, 3);
});

test("settings: luuna-autonomy/1 names; camelCase accepted with a warning; enabled, paused; coach and sentinel keys", async () => {
  let s = setup({ global: { autonomy: { concurrentRuns: 2, dailySpendCap: 3, pick_up: false } } });
  let r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.max_concurrent, 2);
  assert.equal(r.autonomy!.daily_spend_cap, 3);
  assert.equal(r.autonomy!.pick_up, false);
  assert.match(r.diagnostics.join("\n"), /concurrentRuns is now autonomy\.max_concurrent[\s\S]*dailySpendCap is now autonomy\.daily_spend_cap/);

  s = setup({ global: { autonomy: { enabled: false } } });
  const off = createAutonomy({ client: () => undefined, project: () => "demo", bin: () => undefined, agentDir: s.agentDir });
  await off.load(loadSettings(s.ctx), s.ctx);
  const g = await off.gate(["scout", "t"], s.ctx);
  assert.ok("refuse" in g && /disabled/.test(g.reason));

  s = setup({ global: { autonomy: "run" }, project: { autonomy: { paused: true, enabled: true } } });
  r = loadSettings(s.ctx);
  assert.equal(r.autonomy!.paused, true, "a project file may pause");
  const p = createAutonomy({ client: () => undefined, project: () => "demo", bin: () => undefined, agentDir: s.agentDir });
  await p.load(r, s.ctx);
  assert.match(p.paused()?.reason ?? "", /paused: true/);

  s = setup({ global: { coach: { enabled: false }, sentinel: { maxPerHour: 10 } }, project: { coach: { enabled: true }, sentinel: { maxPerHour: 60 } } });
  r = loadSettings(s.ctx);
  assert.deepEqual(r.coach, { enabled: false });
  assert.deepEqual(r.sentinel, { maxPerHour: 10 });
  assert.match(r.diagnostics.join("\n"), /may only turn the coach off[\s\S]*sentinel ignored/);
});

test("caps: concurrent runs, attempts per ticket, daily spend", () => {
  const caps = { ...DEFAULT_AUTONOMY, max_concurrent: 1, max_cycles_per_ticket: 2, daily_spend_cap: 10 };
  const busy = decide(["approve-policy", "p"], facts({ caps, executing: 1 }));
  assert.ok("refuse" in busy && /max_concurrent 1/.test(busy.reason));
  const tried = decide(["scout", "t-1"], facts({ caps, attempts: 2, ticket: "t-1" }));
  assert.ok("refuse" in tried && /max_cycles_per_ticket 2/.test(tried.reason));
  const spent = decide(["scout", "t-1"], facts({ caps, spendToday: 10.5 }));
  assert.ok("refuse" in spent && /\$10\.50.*\$10\.00/.test(spent.reason));
  assert.ok("ok" in decide(["scout", "t-1"], facts({ caps, spendToday: 9, attempts: 1, executing: 0 })));
  assert.equal(costOf({ usage: { cost_usd: 1.25 } }), 1.25);
  assert.equal(costOf({}), 0);
});

/** A stub RuntimeClient: run list, run show with usage, plan show, run cancel. */
function stubClient(runs: any[], costs: Record<string, number> = {}) {
  const calls: string[][] = [];
  return {
    calls,
    client: {
      bin: undefined, problem: undefined,
      health: async () => ({ status: "ok", build_identity: "x" }),
      follow: async () => ({ ended: true, lastSeq: 0 }),
      run: async (args: string[]) => {
        calls.push(args);
        if (args[0] === "run" && args[1] === "list") return { ok: true, code: 0, json: runs, stdout: "", stderr: "" };
        if (args[0] === "run" && args[1] === "show") {
          const r = runs.find((x) => x.id === args[2]);
          return { ok: !!r, code: r ? 0 : 1, json: r ? { ...r, usage: { cost_usd: costs[r.id] ?? 0 } } : undefined, stdout: "", stderr: "" };
        }
        if (args[0] === "plan" && args[1] === "show") return { ok: true, code: 0, json: { id: args[2], ticket_id: "t-1" }, stdout: "", stderr: "" };
        if (args[0] === "run" && args[1] === "cancel") return { ok: true, code: 0, json: {}, stdout: "", stderr: "" };
        return { ok: false, code: 2, stdout: "", stderr: "unsupported" };
      },
    } as any,
  };
}

const today = new Date().toISOString();

test("gate: spend is summed from today's runs of this project via run show usage", async () => {
  const s = setup({ global: { autonomy: { daily_spend_cap: 3, max_concurrent: 4, max_cycles_per_ticket: 5 } } });
  const { client, calls } = stubClient([
    { id: "run-a", project_id: "demo", state: "completed", created_at: today, metadata: { kind: "workflow", ticket_id: "t-9" } },
    { id: "run-b", project_id: "demo", state: "failed", created_at: today, metadata: { kind: "workflow", ticket_id: "t-9" } },
    { id: "run-c", project_id: "other", state: "completed", created_at: today, metadata: { kind: "workflow" } },
    { id: "run-d", project_id: "demo", state: "completed", created_at: "2020-01-01T00:00:00Z", metadata: { kind: "workflow" } },
  ], { "run-a": 2, "run-b": 1.5, "run-c": 100, "run-d": 100 });
  const a = createAutonomy({ client: () => client, project: () => "demo", bin: () => undefined, agentDir: s.agentDir });
  await a.load(loadSettings(s.ctx), s.ctx);
  const r = await a.gate(["scout", "t-1"], s.ctx);
  assert.ok("refuse" in r && /\$3\.50/.test(r.reason), JSON.stringify(r));
  assert.ok(!calls.some((c) => c[2] === "run-c" || c[2] === "run-d"), "other projects and other days are not read");
  assert.ok("ok" in (await a.gate(["run", "list"], s.ctx)), "reads always pass");
});

test("gate: attempts per ticket from the plan's ticket, and the per-project level", async () => {
  const s = setup({ global: { autonomy: { max_cycles_per_ticket: 1, max_concurrent: 4, projects: { other: "ask" } } } });
  const { client } = stubClient([{ id: "run-a", project_id: "demo", state: "failed", created_at: today, metadata: { kind: "workflow", ticket_id: "t-1" } }]);
  let project = "demo";
  const a = createAutonomy({ client: () => client, project: () => project, bin: () => undefined, agentDir: s.agentDir });
  await a.load(loadSettings(s.ctx), s.ctx);
  const r = await a.gate(["approve-policy", "plan-1"], s.ctx);
  assert.ok("refuse" in r && /Ticket t-1 has had 1 attempts/.test(r.reason), JSON.stringify(r));
  project = "other";
  assert.equal(a.level(), "ask");
  const q = await a.gate(["tickets", "adopt", "x"], s.ctx);
  assert.ok("refuse" in q && /"ask"/.test(q.reason));
});

test("pause, cancel-running, resume", async () => {
  const s = setup();
  const { client, calls } = stubClient([
    { id: "run-live", project_id: "demo", state: "running", created_at: today },
    { id: "run-wait", project_id: "demo", state: "plan_ready", created_at: today },
  ]);
  const a = createAutonomy({ client: () => client, project: () => "demo", bin: () => undefined, agentDir: s.agentDir });
  await a.load(loadSettings(s.ctx), s.ctx);
  const out = await a.pause(s.ctx, { cancelRunning: true });
  assert.match(out, /paused/i);
  assert.deepEqual(calls.filter((c) => c[1] === "cancel").map((c) => c[2]), ["run-live"]);
  const r = await a.gate(["scout", "t"], s.ctx);
  assert.ok("refuse" in r && /paused/.test(r.reason) && /\/luuna-resume/.test(r.reason));
  assert.ok("ok" in (await a.gate(["run", "show", "x"], s.ctx)));
  await a.resume(s.ctx);
  assert.equal(a.paused(), undefined);
});

test("failure streak: N failed cycles pause, file a ticket, notify; success resets", async () => {
  // The threshold is the ADR's fixed 3; a setting for it is ignored with a diagnostic.
  const s = setup({ global: { autonomy: { failedCyclesBeforePause: 2 } } });
  assert.match(loadSettings(s.ctx).diagnostics.join("\n"), /fixed \(ADR 0106\)/);
  const filed: { title: string; output: string; labels?: string[] }[] = [];
  const a = createAutonomy({
    client: () => undefined, project: () => "demo", bin: () => undefined, agentDir: s.agentDir,
    fileTicket: async (t) => (filed.push(t), "ticket-42"),
  });
  await a.load(loadSettings(s.ctx), s.ctx);
  await a.recordCycle("r1", "failed", s.ctx);
  await a.recordCycle("r2", "completed", s.ctx);
  assert.equal(a.streak(), 0);
  await a.recordCycle("r3", "failed", s.ctx, "validation.failed npm-test");
  await a.recordCycle("r3", "failed", s.ctx); // the same run counts once
  assert.equal(a.streak(), 1);
  await a.recordCycle("r4", "stopped", s.ctx);
  assert.equal(a.streak(), 2);
  assert.equal(a.paused(), undefined);
  await a.recordCycle("r5", "failed", s.ctx);
  assert.equal(a.streak(), 3);
  assert.ok(a.paused());
  assert.equal(filed.length, 1);
  assert.deepEqual(filed[0]!.labels, ["dogfood", "pi-extension"]);
  assert.match(filed[0]!.output, /r3 failed: validation\.failed npm-test[\s\S]*r5 failed/);
  assert.match(s.notes.join("\n"), /paused itself.*ticket-42/);
  const r = await a.gate(["scout", "t"], s.ctx);
  assert.ok("refuse" in r);
});

test("quiet hours: notifications are queued, not shown, and /luuna-today lists them", async () => {
  assert.equal(inQuietHours("22:00-07:00", new Date(2026, 0, 1, 23, 30)), true);
  assert.equal(inQuietHours("22:00-07:00", new Date(2026, 0, 1, 6, 59)), true);
  assert.equal(inQuietHours("22:00-07:00", new Date(2026, 0, 1, 12, 0)), false);
  assert.equal(inQuietHours("09:00-17:00", new Date(2026, 0, 1, 12, 0)), true);
  assert.equal(inQuietHours(null, new Date()), false);
  const s = setup({ global: { autonomy: { quiet_hours: "00:00-23:59" } } });
  const a = createAutonomy({ client: () => undefined, project: () => "demo", bin: () => undefined, agentDir: s.agentDir, now: () => new Date(new Date().setHours(12, 0)) });
  await a.load(loadSettings(s.ctx), s.ctx);
  a.notify(s.ctx, "a run settled", "info");
  assert.deepEqual(s.notes, []);
  const screen = (await a.today(s.ctx)).join("\n");
  assert.match(screen, /Held during quiet hours \(1\)[\s\S]*a run settled/);
});

test("change log: each changed value once, with who and when; /luuna-today shows it", async () => {
  const s = setup({ global: { autonomy: { level: "propose", daily_spend_cap: 4 } } });
  const paths = autonomyPaths(s.agentDir);
  const first = logChanges(loadSettings(s.ctx), paths);
  assert.deepEqual(first.map((r) => r.field).sort(), ["daily_spend_cap", "level"]);
  assert.match(String(first[0]!.who), /luuna\.json$/);
  assert.equal(logChanges(loadSettings(s.ctx), paths).length, 0, "unchanged values are not logged again");
  writeFileSync(join(s.agentDir, "luuna.json"), JSON.stringify({ autonomy: { level: "propose" } }));
  const back = logChanges(loadSettings(s.ctx), paths);
  assert.deepEqual(back.map((r) => [r.field, r.to, r.who]), [["daily_spend_cap", null, "default"]]);
  assert.equal(readFileSync(paths.log, "utf8").trim().split("\n").length, 3);
  const a = createAutonomy({ client: () => undefined, project: () => "demo", bin: () => undefined, agentDir: s.agentDir });
  await a.load(loadSettings(s.ctx), s.ctx);
  const screen = (await a.today(s.ctx)).join("\n");
  assert.match(screen, /── Autonomy[\s\S]*level: "run" -> "propose"/);
  assert.match(screen, /level propose \(local\)/);
});

test("today: runs, PRs, approvals (policy vs delegated), waiting on owner, sentinel, coach, spend", async () => {
  const s = setup({ global: { autonomy: { daily_spend_cap: 20 } } });
  const { client } = stubClient([
    { id: "run-11111111", project_id: "demo", state: "published", created_at: today, pr_url: "https://x/pull/7", metadata: { kind: "workflow", ticket_id: "t-1" } },
    { id: "run-22222222", project_id: "demo", state: "failed", created_at: today, metadata: { kind: "workflow", ticket_id: "t-2" } },
    { id: "run-33333333", project_id: "demo", state: "needs_human", created_at: today, metadata: { kind: "workflow" } },
  ], { "run-11111111": 1.5, "run-22222222": 0.5 });
  const a = createAutonomy({
    client: () => client, project: () => "demo", bin: () => undefined, agentDir: s.agentDir,
    sentinelToday: () => [{ ticket: "ticket-aaaabbbb-1111-2222-3333-444444444444", project: "luuna", owner: "luuna", title: "runtime refused", labels: ["dogfood", "runtime"], action: "filed" }],
    coachDigest: () => "coach: 2 suggestions",
  });
  await a.load(loadSettings(s.ctx), s.ctx);
  a.note("policy", "plan-a");
  a.note("delegated", "plan-b", "approved by delegation");
  a.note("refused", "plan-c", "the policy refused it");
  const screen = (await a.today(s.ctx)).join("\n");
  assert.match(screen, /── Runs \(3\)/);
  assert.match(screen, /── Pull requests \(1\)[\s\S]*pull\/7/);
  assert.match(screen, /── Approvals \(1 policy · 1 delegated\)/);
  assert.match(screen, /── Waiting on you \(2\)[\s\S]*needs human[\s\S]*next: lu run show[\s\S]*failed[\s\S]*next: lu run audit/);
  assert.match(screen, /🐞\s+aaaabbbb\s+luuna\s+dogfood,runtime\s+runtime refused/);
  assert.match(screen, /coach: 2 suggestions/);
  assert.match(screen, /\$2\.00 today in this project · \$20\.00 daily cap/);
  assert.doesNotMatch(screen, /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
});

test("runtime-owned: lu autonomy detected through lu help --all, its setting wins, pause uses it", async () => {
  assert.equal(helpHasAutonomy("START\n  autonomy                 Show or set autonomy\n"), true);
  assert.equal(helpHasAutonomy("  health   Check\n"), false);
  const dir = mkdtempSync(join(tmpdir(), "stub-lu-"));
  const bin = join(dir, "lu");
  writeFileSync(bin, `#!/bin/sh
echo "$@ NOAUTO=$LUUNA_NO_AUTO_START" >> "${dir}/calls"
case "$1 $2" in
  "help --all") printf 'USAGE\\n  autonomy   Show or set the autonomy level\\n';;
  "autonomy show") printf '{"schema":"luuna-autonomy/1","level":"ask","max_concurrent":2,"paused":false}';;
  "autonomy pause") exit 0;;
  *) exit 2;;
esac
`);
  chmodSync(bin, 0o755);
  const got = await detectRuntimeAutonomy(bin, dir);
  assert.equal(got.owned, true);
  assert.equal(got.config?.level, "ask");
  assert.equal(got.config?.max_concurrent, 2);
  const s = setup({ global: { autonomy: "run" } });
  const a = createAutonomy({ client: () => undefined, project: () => "demo", bin: () => bin, agentDir: s.agentDir });
  await a.load(loadSettings(s.ctx), s.ctx);
  assert.equal(a.runtimeOwned(), true);
  assert.equal(a.level(), "ask", "the runtime's setting is the source of truth");
  assert.match(await a.pause(s.ctx, { cancelRunning: true }), /lu autonomy pause/);
  const calls = readFileSync(join(dir, "calls"), "utf8");
  assert.match(calls, /autonomy pause --cancel-running/);
  assert.ok(calls.split("\n").filter(Boolean).every((l) => /NOAUTO=1$/.test(l)), "never auto-starts the runtime");
  // Without the verb (the fake exits non-zero), the mirror is used.
  assert.equal((await detectRuntimeAutonomy(join(dir, "missing"), dir)).owned, false);
});

test("orchestrator text is kept under the budget", () => {
  const long = ["---", "name: x", "---", "# Title", ...Array.from({ length: 400 }, (_, i) => `line ${i} ${"word ".repeat(10)}`), "## Next", "a"].join("\n");
  const out = summarise(long, 2000);
  assert.ok(out.length <= 2000, String(out.length));
  assert.match(out, /# Title/);
  assert.match(out, /summarised/);
  assert.equal(summarise("short", 2000), "short");
});
