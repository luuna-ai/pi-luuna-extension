/**
 * Runtime mode end to end in the extension: the real lu for local verbs, test/fake-runtime-lu.ts for
 * the runtime. Never the real runtime.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLuuna } from "../extensions/luuna/index.ts";
import { LU, scratchRepo } from "./helpers.ts";
import { FAKE_RUNS, fakeRuntimeLu } from "./fake-runtime-lu.ts";
import { LocalVerbProbe } from "../src/lu.ts";
import { gatherPrime } from "../src/context.ts";
import { registerConfigTool, registerLuTools } from "../src/tools.ts";

type Handler = (event: any, ctx: any) => any;

function lenient<T extends object>(target: T): T {
  return new Proxy(target, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
}

function fakePi() {
  const handlers = new Map<string, Handler[]>();
  const status = new Map<string, string | undefined>();
  const tools = new Map<string, any>();
  let active: string[] = [];
  const pi: any = lenient({
    registerTool: (t: any) => (tools.set(t.name, t), active.includes(t.name) || active.push(t.name)),
    getActiveTools: () => [...active],
    setActiveTools: (names: string[]) => (active = [...names]),
    registerFlag: () => {},
    getFlag: () => undefined,
    on: (e: string, h: Handler) => handlers.set(e, [...(handlers.get(e) ?? []), h]),
  });
  const ctx = (cwd: string): any => ({
    cwd,
    hasUI: true,
    isProjectTrusted: () => true,
    signal: undefined,
    ui: lenient({ setStatus: (k: string, v: string | undefined) => status.set(k, v) }),
  });
  const emit = async (e: string, event: any, c: any) => {
    let last: any;
    for (const h of handlers.get(e) ?? []) last = (await h(event, c)) ?? last;
    return last;
  };
  return { pi, status, ctx, emit, tools, active: () => active };
}

/** What the model sees from tools: the active tools and their prompt contributions. */
function promptTools(tools: Map<string, any>, active: string[]) {
  return active.filter((n) => tools.has(n)).sort().map((n) => {
    const t = tools.get(n);
    return { name: n, snippet: t.promptSnippet, guidelines: t.promptGuidelines, description: t.description };
  });
}

/** v0.3.0's tools, registered by the unchanged src/tools.ts. */
function v030Tools() {
  const f = fakePi();
  registerLuTools(f.pi, { client: () => ({ lu: undefined, problem: "x" }), workspace: async () => ({ root: "/" }) as any, lock: {} as any, agentName: () => "agent:pi", afterWrite: async () => {} } as any);
  registerConfigTool(f.pi);
  return promptTools(f.tools, f.active());
}

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const apply = (v: Record<string, string | undefined>) => {
    for (const [k, value] of Object.entries(v)) {
      if (value === undefined) delete process.env[k];
      else process.env[k] = value;
    }
  };
  apply(vars);
  try {
    return await fn();
  } finally {
    apply(old);
  }
}

async function until(check: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
}

const bash = (command: string) => ({ toolName: "bash", input: { command } });

test("runtime mode: footer, context, bash guard and host.run", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
  const fake = fakeRuntimeLu();
  // The extension names the runtime project after the repository folder.
  fake.set({ runs: FAKE_RUNS.map((r: any) => ({ ...r, project_id: "repo" })) });
  await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi, { runtimeBin: fake.bin });
    const ctx = f.ctx(repo);
    await f.emit("session_start", { reason: "startup" }, ctx);
    try {
      assert.equal(host.mode!(), "runtime");
      assert.ok(host.runtime!());
      assert.ok(f.active().includes("lu_runtime"), "lu_runtime is active in runtime mode");
      // The session_start probe never starts the runtime.
      const probes = fake.envs().filter((e) => e.args[0] === "health");
      assert.ok(probes.length > 0);
      for (const e of probes) assert.equal(e.noAutoStart, "1");
      await until(() => /◐ 1 /.test(f.status.get("luuna") ?? ""));
      await host.refresh(ctx);
      await until(() => /◐ 1 /.test(f.status.get("luuna") ?? ""));
      assert.match(f.status.get("luuna") ?? "", /^luuna ◆ runtime feedface · ◐ 1 · ◌ 0 · /);
      const shown = [...f.status.values()].filter(Boolean).join(" ");
      assert.equal(shown.match(/◐/g)?.length, 1, `the run counts appear once in the footer: ${shown}`);

      const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
      await f.emit("before_agent_start", event, ctx);
      assert.match(event.systemPromptOptions.sections.luuna ?? "", /Runtime mode \(autonomy full\)[\s\S]*Never stop to ask[\s\S]*luuna-runtime skill[\s\S]*Preflight warnings:/);
      assert.ok(host.warnings!().some((w) => /1 run\(s\) executing/.test(w)), host.warnings!().join("\n"));

      assert.equal(await f.emit("tool_call", bash("lu run list --json"), ctx), undefined);
      const approve = await f.emit("tool_call", bash("lu plan approve plan-1 --hands-off"), ctx);
      assert.equal(approve?.block, true);
      assert.match(approve.reason, /lu_runtime/);
      const policy = await f.emit("tool_call", bash("lu set-approval-policy x"), ctx);
      assert.equal(policy?.block, true);
      assert.match(policy.reason, /forbidden/);

      const r = await host.run(ctx, ["run", "list", "--json"]);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /run-fake-1/);
      const refused = await host.run(ctx, ["publish", "run-fake-1"]);
      assert.equal(refused.code, 126);
    } finally {
      await f.emit("session_shutdown", {}, ctx);
    }
  });
});

test("mode local in settings keeps local mode exactly", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(join(agentDir, "luuna.json"), JSON.stringify({ mode: "local" }));
  const fake = fakeRuntimeLu();
  await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi, { runtimeBin: fake.bin });
    const ctx = f.ctx(repo);
    await f.emit("session_start", { reason: "startup" }, ctx);
    try {
      assert.equal(host.mode!(), "local");
      assert.equal(host.runtime!(), undefined);
      assert.match(f.status.get("luuna") ?? "", / · local$/);
      const blocked = await f.emit("tool_call", bash("lu run list --json"), ctx);
      assert.equal(blocked?.block, true);
      assert.match(blocked.reason, /needs the Luuna runtime/);
      assert.equal(fake.calls().length, 0);
    } finally {
      await f.emit("session_shutdown", {}, ctx);
    }
  });
});

test("auto mode falls back to local when the runtime is down", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
  const fake = fakeRuntimeLu({ down: true });
  await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi, { runtimeBin: fake.bin });
    const ctx = f.ctx(repo);
    await f.emit("session_start", { reason: "startup" }, ctx);
    try {
      assert.equal(host.mode!(), "local");
      assert.match(f.status.get("luuna") ?? "", / · local · runtime down — start it with `just lu-start`$/);
      assert.equal(f.tools.has("lu_runtime"), false);
      for (const e of fake.envs()) assert.equal(e.noAutoStart, "1", `probe ${e.args.join(" ")} may start the runtime`);
    } finally {
      await f.emit("session_shutdown", {}, ctx);
    }
  });
});

for (const variant of ["mode local", "auto, runtime down"] as const) {
  test(`local mode (${variant}): tools and system prompt are v0.3.0's`, { skip: !LU && "lu not found" }, async () => {
    const { repo, home } = scratchRepo();
    const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
    if (variant === "mode local") writeFileSync(join(agentDir, "luuna.json"), JSON.stringify({ mode: "local" }));
    const fake = fakeRuntimeLu({ down: variant !== "mode local" });
    await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
      const f = fakePi();
      const host = createLuuna(f.pi, { runtimeBin: fake.bin });
      const ctx = f.ctx(repo);
      await f.emit("session_start", { reason: "startup" }, ctx);
      try {
        assert.equal(host.mode!(), "local");
        assert.deepEqual(promptTools(f.tools, f.active()), v030Tools());
        const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
        await f.emit("before_agent_start", event, ctx);
        const v030 = await gatherPrime(new LocalVerbProbe(LU!), repo);
        if (v030) assert.equal(event.systemPromptOptions.sections.luuna, v030);
        else assert.equal(event.systemPromptOptions.sections.luuna, undefined);
      } finally {
        await f.emit("session_shutdown", {}, ctx);
      }
    });
  });
}

test("mode runtime with the runtime down: lu_runtime answers with the next step", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
  writeFileSync(join(agentDir, "luuna.json"), JSON.stringify({ mode: "runtime" }));
  const fake = fakeRuntimeLu({ down: true });
  await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi, { runtimeBin: fake.bin });
    const ctx = f.ctx(repo);
    await f.emit("session_start", { reason: "startup" }, ctx);
    try {
      assert.equal(host.mode!(), "local");
      assert.match(f.status.get("luuna") ?? "", /runtime down — start it with `just lu-start`/);
      assert.ok(f.active().includes("lu_runtime"));
      const r = await f.tools.get("lu_runtime").execute("id", { args: ["run", "list"] }, undefined, undefined, ctx);
      assert.equal(r.isError, true);
      assert.match(r.content[0].text, /just lu-start/);
      for (const e of fake.envs()) assert.equal(e.noAutoStart, "1");
    } finally {
      await f.emit("session_shutdown", {}, ctx);
    }
  });
});

test("autonomy: the level gates lu_runtime, /luuna-pause and /luuna-today work, the change log is written", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const agentDir = mkdtempSync(join(tmpdir(), "rt-ext-agent-"));
  writeFileSync(join(agentDir, "luuna.json"), JSON.stringify({ autonomy: { level: "ask", dailySpendCap: 5 } }));
  const fake = fakeRuntimeLu();
  fake.set({ runs: FAKE_RUNS.map((r: any) => ({ ...r, project_id: "repo" })) });
  await withEnv({ LU_BIN: LU, HOME: home, PI_CODING_AGENT_DIR: agentDir }, async () => {
    const f = fakePi();
    const commands = new Map<string, any>();
    const pi = new Proxy(f.pi, { get: (t: any, k) => (k === "registerCommand" ? (n: string, o: any) => commands.set(n, o) : t[k]) });
    const host = createLuuna(pi, { runtimeBin: fake.bin });
    const notes: string[] = [];
    const ctx = { ...f.ctx(repo), ui: lenient({ setStatus: () => {}, notify: (t: string) => notes.push(t) }) };
    await f.emit("session_start", { reason: "startup" }, ctx);
    try {
      assert.equal(host.mode!(), "runtime");
      for (const c of ["luuna-pause", "luuna-resume", "luuna-today", "luuna-orchestrator"]) assert.ok(commands.has(c), c);
      const event = { systemPromptOptions: { sections: {} as Record<string, string> } };
      await f.emit("before_agent_start", event, ctx);
      assert.match(event.systemPromptOptions.sections.luuna ?? "", /Runtime mode \(autonomy supervised\)[\s\S]*Autonomy level ask/);
      assert.equal(event.systemPromptOptions.sections["luuna-orchestrator"], undefined, "no runtime.json repository: no orchestrator section");

      const tool = f.tools.get("lu_runtime");
      const refused = await tool.execute("id", { args: ["scout", "ticket-1"] }, undefined, undefined, ctx);
      assert.equal(refused.isError, true);
      assert.match(refused.content[0].text, /"ask"/);
      assert.ok(!fake.calls().some((c: string[]) => c[0] === "scout"), "the gate refuses before lu runs");
      const read = await tool.execute("id", { args: ["run", "list"] }, undefined, undefined, ctx);
      assert.notEqual(read.isError, true);

      // The pause is the owner's: the model cannot reach `lu autonomy` through bash, host.run or lu_runtime.
      const viaBash = await f.emit("tool_call", bash("lu autonomy pause --cancel-running"), ctx);
      assert.equal(viaBash?.block, true);
      assert.match(viaBash.reason, /owner/);
      assert.equal((await host.run(ctx, ["autonomy", "pause"])).code, 126);
      const viaTool = await tool.execute("id", { args: ["autonomy", "pause"] }, undefined, undefined, ctx);
      assert.equal(viaTool.isError, true);

      await commands.get("luuna-pause").handler("", ctx);
      assert.match(notes.join("\n"), /paused/i);
      await commands.get("luuna-today").handler("", ctx);
      assert.match(notes.at(-1)!, /luuna today[\s\S]*today in this project · \$5\.00 daily cap[\s\S]*── Autonomy[\s\S]*paused: [\s\S]*->/);
      await commands.get("luuna-resume").handler("", ctx);
      assert.match(notes.at(-1)!, /resumed/i);
      const log = readFileSync(join(agentDir, "luuna", "autonomy-log.jsonl"), "utf8");
      assert.match(log, /"field":"level".*"to":"ask"/);
    } finally {
      await f.emit("session_shutdown", {}, ctx);
    }
  });
});
