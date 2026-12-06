/**
 * Loads the extension into a stand-in for Pi's ExtensionAPI and drives it like Pi would:
 * session_start, before_agent_start, tool calls and guards, against the real lu binary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import luuna, { createLuuna } from "../extensions/luuna/index.ts";
import { LU, scratchRepo } from "./helpers.ts";

// These tests describe local mode. Pin it with an agent directory of their own, so a Luuna runtime
// running on this machine (auto mode) and the person's own settings do not change them.
const testAgentDir = mkdtempSync(join(tmpdir(), "pi-luuna-ext-agent-"));
writeFileSync(join(testAgentDir, "luuna.json"), JSON.stringify({ mode: "local" }));
process.env.PI_CODING_AGENT_DIR = testAgentDir;

type Handler = (event: any, ctx: any) => any;

/** Members a test does not set up answer as a no-op, so other modules' registrations load. */
function lenient<T extends object>(target: T): T {
  return new Proxy(target, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
}

function fakePi() {
  const tools = new Map<string, any>();
  const commands = new Map<string, any>();
  const handlers = new Map<string, Handler[]>();
  const status = new Map<string, string | undefined>();
  const confirms: string[] = [];
  let confirmAnswer = true;
  const messages: string[] = [];
  const pasted: string[] = [];
  let selectIndex: number | undefined = 0;
  const pi: any = lenient({
    registerTool: (t: any) => tools.set(t.name, t),
    registerCommand: (n: string, c: any) => commands.set(n, c),
    registerFlag: () => {},
    getFlag: () => undefined,
    on: (e: string, h: Handler) => handlers.set(e, [...(handlers.get(e) ?? []), h]),
  });
  const ctx = (cwd: string, trusted = true): any => ({
    cwd,
    hasUI: true,
    isProjectTrusted: () => trusted,
    signal: undefined,
    ui: lenient({
      setStatus: (k: string, v: string | undefined) => status.set(k, v),
      notify: (text: string) => messages.push(text),
      pasteToEditor: (text: string) => pasted.push(text),
      select: async (_title: string, items: string[]) => (selectIndex === undefined ? undefined : items[selectIndex]),
      input: async () => undefined,
      confirm: async (title: string) => (confirms.push(title), confirmAnswer),
    }),
  });
  const emit = async (e: string, event: any, c: any) => {
    let last: any;
    for (const h of handlers.get(e) ?? []) last = (await h(event, c)) ?? last;
    return last;
  };
  return {
    pi, tools, commands, status, confirms, messages, pasted, ctx, emit,
    select: (n?: number) => { selectIndex = n; },
    setConfirm: (v: boolean) => (confirmAnswer = v),
  };
}

async function call(f: ReturnType<typeof fakePi>, cwd: string, name: string, params: any, ctx = f.ctx(cwd)) {
  const r = await f.tools.get(name).execute("id", params, undefined, undefined, ctx);
  const text = r.content.map((c: any) => c.text).join("");
  return { ...r, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
}

/** Run with these environment variables, restoring the old values afterwards. */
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

test("full local workflow with no runtime", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  // LU_BIN first: with HOME replaced, a launcher that reads $HOME/.config/luuna could no longer be resolved.
  await withEnv({
    LU_BIN: LU,
    HOME: home,
    LUUNA_URL: "http://127.0.0.1:4242", // must be scrubbed before lu runs
    LUUNA_API_TOKEN: "secret",
  }, async () => {
    const f = fakePi();
    luuna(f.pi);
    assert.deepEqual([...f.tools.keys()].sort(), ["lu_config", "lu_intent", "lu_memory", "lu_prompts", "lu_tickets"]);

    await f.emit("session_start", { reason: "startup" }, f.ctx(repo));
    assert.match(f.status.get("luuna") ?? "", /no tickets store · local$/);

    for (const g of ["tickets", "memory", "prompts", "intent"]) {
      const r = await call(f, repo, `lu_${g}`, { verb: "init" });
      assert.ok(!r.isError, `${g} init: ${r.text}`);
    }

    const created = await call(f, repo, "lu_tickets", { verb: "new-issue", args: ["--title", "Write the README", "--type", "task"] });
    assert.ok(!created.isError, created.text);
    const id = created.json.id as string;
    assert.match(f.status.get("luuna") ?? "", /1 ready · local$/);

    const ready = await call(f, repo, "lu_tickets", { verb: "ready" });
    assert.equal(ready.json.count, 1);
    const claim = await call(f, repo, "lu_tickets", { verb: "claim", args: [id] });
    assert.ok(!claim.isError, claim.text);
    const shown = await call(f, repo, "lu_tickets", { verb: "show-issue", args: [id] });
    assert.match(shown.text, /agent:pi/);
    const close = await call(f, repo, "lu_tickets", { verb: "close", args: [id] });
    assert.ok(!close.isError, close.text);

    const domain = await call(f, repo, "lu_memory", { verb: "add-domain", args: ["docs"] });
    assert.ok(!domain.isError, domain.text);
    const rec = await call(f, repo, "lu_memory", {
      verb: "record",
      args: ["docs", "--type", "convention", "--description", "READMEs use sentence-case headings"],
    });
    assert.ok(!rec.isError, rec.text);

    const sprout = await call(f, repo, "lu_intent", { verb: "sprout", args: ["Document the extension"] });
    assert.ok(!sprout.isError, sprout.text);
    assert.equal(sprout.json.author, "agent:pi");

    const human = await call(f, repo, "lu_intent", { verb: "sprout", args: ["--as", "human:brody", "x"] });
    assert.ok(human.isError);

    // Unknown verbs and failures come back as errors.
    const bad = await call(f, repo, "lu_tickets", { verb: "show-issue", args: ["nope-123"] });
    assert.ok(bad.isError);

    // Destructive verbs ask the person first.
    f.setConfirm(false);
    const del = await call(f, repo, "lu_memory", { verb: "delete-domain", args: ["docs"] });
    assert.ok(del.isError);
    assert.deepEqual(f.confirms, ["Allow lu memory delete-domain?"]);

    // Context: one system-prompt section with lu prime and intent prime.
    const opts = { sections: {} as Record<string, string> };
    await f.emit("before_agent_start", { systemPromptOptions: opts }, f.ctx(repo));
    assert.match(opts.sections.luuna ?? "", /lu_tickets/);
    assert.match(opts.sections.luuna ?? "", /Missions Quick Reference/);
    assert.match(opts.sections.luuna ?? "", /Project intent/);

    // Guards.
    const block = (toolName: string, input: any) => f.emit("tool_call", { toolName, input }, f.ctx(repo));
    assert.equal((await block("edit", { path: ".luuna/missions/issues.jsonl" }))?.block, true);
    assert.equal((await block("write", { path: ".luuna/roots/human/x/idea.md" }))?.block, true);
    assert.equal((await block("write", { path: ".luuna/atlas/expertise/docs.jsonl" }))?.block, true);
    assert.equal(await block("write", { path: "src/index.ts" }), undefined);
    assert.equal((await block("bash", { command: "lu plan list" }))?.block, true);
    assert.equal((await block("bash", { command: "git status && lu run show 1" }))?.block, true);
    // Wrapped runtime verbs reach the same guard (src/bash.ts reads -c strings and substitutions).
    assert.equal((await block("bash", { command: 'bash -c "lu plan list"' }))?.block, true);
    assert.equal((await block("bash", { command: '"$(command -v lu)" plan list' }))?.block, true);
    assert.equal(await block("bash", { command: 'bash -c "lu tickets ready --json"' }), undefined);
    assert.equal(await block("bash", { command: "lu tickets ready --json" }), undefined);
    assert.equal(await block("bash", { command: "lu plan --help" }), undefined);

    // Nothing was written to HOME: no runtime token, no runtime settings, no gh state from lu prime.
    assert.deepEqual(readdirSync(home), []);
    assert.ok(existsSync(join(repo, ".luuna", "missions", "issues.jsonl")));
  });
});

test("without lu the tools explain what is missing", async () => {
  await withEnv({ PATH: "/nonexistent", LU_BIN: undefined }, async () => {
    const f = fakePi();
    luuna(f.pi);
    await f.emit("session_start", { reason: "startup" }, f.ctx(process.cwd()));
    assert.match(f.status.get("luuna") ?? "", /lu not found/);
    const r = await call(f, process.cwd(), "lu_tickets", { verb: "ready" });
    assert.ok(r.isError);
    assert.match(r.text, /lu is not available/);
  });
});

const realLu = { skip: !LU && "lu not found" };
function native(cwd: string, args: string[]) {
  return execFileSync(LU!, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
function gitAt(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

test("context, store discovery and file memory follow the checkout and tool directory", realLu, async () => {
  const { repo } = scratchRepo();
  const nested = join(repo, "other");
  const src = join(repo, "src");
  mkdirSync(src);
  mkdirSync(nested);
  gitAt(nested, "init", "-q");
  native(repo, ["tickets", "init"]);
  native(repo, ["memory", "init"]);
  native(repo, ["memory", "add-domain", "docs"]);
  writeFileSync(join(src, "index.ts"), "// hi");
  native(repo, ["memory", "record", "docs", "--type", "pattern", "--name", "file-convention", "--description", "Always use the file convention", "--files", "src/index.ts"]);
  const f = fakePi();
  luuna(f.pi);
  await f.emit("session_start", {}, f.ctx(src));
  const context = async (cwd: string) => {
    const opts = { sections: { luuna: "stale" } as Record<string, string | undefined> };
    await f.emit("before_agent_start", { systemPromptOptions: opts }, f.ctx(cwd));
    return opts.sections.luuna;
  };
  const initial = await context(src);
  native(repo, ["tickets", "new-issue", "--title", "Created outside Pi"]);
  assert.doesNotMatch(initial ?? "", /Created outside Pi/);
  // The section is reloaded from disk on every turn.
  assert.match((await context(src)) ?? "", /Created outside Pi/);
  const read = await f.emit("tool_result", { toolName: "read", input: { path: "@index.ts" }, content: [], isError: false }, f.ctx(src));
  assert.match(read?.content[0].text, /Always use the file convention/);
  const guard = await f.emit("tool_call", { toolName: "edit", input: { path: "../.luuna/missions/issues.jsonl" } }, f.ctx(src));
  assert.equal(guard?.block, true);
  assert.equal(await context(nested), undefined);
  assert.match((await call(f, nested, "lu_tickets", { verb: "ready" })).text, /No .luuna\/missions/);
  assert.ok(!(await call(f, nested, "lu_tickets", { verb: "init" })).isError);
  assert.equal((await call(f, nested, "lu_tickets", { verb: "ready" })).json.count, 0);
  assert.equal((await call(f, src, "lu_tickets", { verb: "ready" })).json.count, 1);
});

test("interactive commands honor cancellation, resolve prompts, search memory and isolate portfolio reads", realLu, async () => {
  const { repo } = scratchRepo();
  const second = scratchRepo().repo;
  const f = fakePi();
  luuna(f.pi);
  await f.emit("session_start", {}, f.ctx(repo));
  const command = (name: string, arg = "") => f.commands.get(name).handler(arg, f.ctx(repo));
  for (const g of ["tickets", "memory", "prompts"]) native(repo, [g, "init"]);
  native(repo, ["tickets", "new-issue", "--title", "First checkout"]);
  native(repo, ["prompts", "create", "--name", "audit", "--section", "task=Check the staged changes"]);
  f.select(undefined);
  await command("luuna-prompt");
  assert.equal(f.pasted.length, 0);
  f.select(0);
  await command("luuna-prompt");
  assert.deepEqual(f.pasted, ["Check the staged changes"]);
  native(repo, ["memory", "add-domain", "docs"]);
  native(repo, ["memory", "record", "docs", "--type", "convention", "--description", "Headings use sentence case"]);
  await command("luuna-memory", "sentence case");
  assert.match(f.messages.at(-1)!, /Headings use sentence case/);
  native(second, ["tickets", "init"]);
  native(second, ["tickets", "new-issue", "--title", "Only in second checkout"]);
  await withEnv({ LUUNA_PI_REPOS: [repo, second, join(second, "missing")].join(delimiter) }, async () => {
    await command("luuna-repos");
    assert.match(f.messages.at(-1)!, /Only in second checkout/);
    assert.match(f.messages.at(-1)!, /directory unavailable/);
    assert.equal(f.messages.at(-1)!.split(realpathSync(repo)).length, 2);
    assert.doesNotMatch((await call(f, repo, "lu_tickets", { verb: "query" })).text, /Only in second checkout/);
  });
});

test("sync commits only the four store paths and honors linked worktree ownership", realLu, async () => {
  const { repo, home } = scratchRepo();
  const f = fakePi();
  luuna(f.pi);
  await f.emit("session_start", {}, f.ctx(repo));
  const command = (name: string, cwd = repo) => f.commands.get(name).handler("", f.ctx(cwd));
  for (const g of ["tickets", "memory", "prompts", "intent"]) {
    const r = await call(f, repo, `lu_${g}`, { verb: "init" });
    assert.ok(!r.isError, r.text);
  }
  writeFileSync(join(repo, "unrelated.md"), "keep in index");
  gitAt(repo, "add", "unrelated.md");
  f.setConfirm(false);
  const oldHead = gitAt(repo, "rev-parse", "HEAD");
  await command("luuna-sync");
  assert.equal(gitAt(repo, "rev-parse", "HEAD"), oldHead);
  f.setConfirm(true);
  await command("luuna-sync");
  const committed = gitAt(repo, "show", "--format=", "--name-only");
  assert.match(committed, /\.luuna\/roots\/events.jsonl/);
  assert.ok(committed.split("\n").every(path => /^\.luuna\/(atlas|missions|beacon|roots)\//.test(path)));
  assert.equal(gitAt(repo, "diff", "--cached", "--name-only"), "unrelated.md");
  await command("luuna-sync");
  assert.match(f.messages.at(-1)!, /up to date/);
  const wt = join(home, "linked tree");
  gitAt(repo, "worktree", "add", "-q", "--detach", wt);
  const ticket = await call(f, wt, "lu_tickets", { verb: "new-issue", args: ["--title", "From linked tree"] });
  assert.ok(!ticket.isError, ticket.text);
  assert.match(native(repo, ["tickets", "ready", "--json"]), /From linked tree/);
  await command("luuna-sync", wt);
  assert.match(f.messages.at(-1)!, /main Git checkout/);
});

test("untrusted sessions stay inactive and raw local mutations use the structured tools", realLu, async () => {
  const { repo } = scratchRepo();
  const f = fakePi();
  luuna(f.pi);
  const untrusted = f.ctx(repo, false);
  await f.emit("session_start", {}, untrusted);
  assert.match(f.status.get("luuna") ?? "", /untrusted/);
  const result = await call(f, repo, "lu_tickets", { verb: "init" }, untrusted);
  assert.ok(result.isError);
  assert.match(result.text, /Trust this project/);
  assert.equal((await f.emit("tool_call", { toolName: "bash", input: { command: "lu prime" } }, untrusted)).block, true);
  // /luuna-init checks host.blocked(); /luuna-sync is gated by register() in src/commands.ts.
  // Neither may ask anything or write in an untrusted project.
  await f.commands.get("luuna-init").handler("", untrusted);
  await f.commands.get("luuna-sync").handler("", untrusted);
  assert.deepEqual(f.confirms, []);
  assert.match(f.messages.join("\n"), /trust/i);
  assert.equal(existsSync(join(repo, ".luuna")), false);
  const opts = { sections: { luuna: "stale" } as Record<string, string | undefined> };
  await f.emit("before_agent_start", { systemPromptOptions: opts }, untrusted);
  assert.equal(opts.sections.luuna, undefined);

  await f.emit("session_start", {}, f.ctx(repo));
  for (const command of ["env FOO=1 lu tickets sync", "lu intent adopt example", "lu memory delete x", "lu --component-verb tickets ready", "lu"]) {
    assert.equal((await f.emit("tool_call", { toolName: "bash", input: { command } }, f.ctx(repo))).block, true, command);
  }
  assert.ok((await call(f, repo, "lu_memory", { verb: "sync" })).isError);
  native(repo, ["memory", "init"]);
  f.setConfirm(false);
  const declined = await call(f, repo, "lu_memory", { verb: "doctor", args: ["--fix"] });
  assert.ok(declined.isError);
  assert.match(declined.text, /declined/);
});

test("an identity that is not agent:<name> stops the lu_* tools, the host and /luuna-init", realLu, async () => {
  const { repo } = scratchRepo();
  await withEnv({ LUUNA_ROOTS_AGENT: undefined, ROOTS_AGENT: "human:brody" }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi);
    const ctx = f.ctx(repo);
    await f.emit("session_start", {}, ctx);
    for (const [tool, verb] of [["lu_tickets", "init"], ["lu_memory", "init"], ["lu_intent", "init"]]) {
      const r = await call(f, repo, tool!, { verb });
      assert.ok(r.isError, `${tool} ${verb}`);
      assert.match(r.text, /ROOTS_AGENT .*not agent:<name>/);
    }
    assert.match(host.blocked(ctx) ?? "", /ROOTS_AGENT .*not agent:<name>/);
    assert.throws(() => host.agentName(), /not agent:<name>/);
    assert.equal((await host.run(ctx, ["tickets", "init"])).code, 126);
    await f.commands.get("luuna-init").handler("", ctx);
    assert.equal(existsSync(join(repo, ".luuna")), false);
  });
});

test("host.run refuses what the extension must never run, and runs local verbs at the root", realLu, async () => {
  const { repo } = scratchRepo();
  const f = fakePi();
  const host = createLuuna(f.pi);
  const untrusted = f.ctx(repo, false);
  await f.emit("session_start", {}, untrusted);
  assert.equal(host.bin(), undefined);
  assert.match(host.problem() ?? "", /not trusted/);
  assert.match(host.blocked(untrusted) ?? "", /not trusted/);
  const refusedUntrusted = await host.run(untrusted, ["tickets", "init"]);
  assert.equal(refusedUntrusted.code, 126);
  assert.match(refusedUntrusted.stderr, /not trusted/);
  assert.equal(existsSync(join(repo, ".luuna")), false);

  const ctx = f.ctx(repo);
  await f.emit("session_start", {}, ctx);
  assert.equal(host.blocked(ctx), undefined);
  assert.equal(host.problem(), undefined);
  assert.ok(host.bin());
  assert.equal(host.agentName(), "agent:pi");
  const sub = join(repo, "sub");
  mkdirSync(sub);
  assert.equal(await host.root(f.ctx(sub)), realpathSync(repo));
  const refusals = [
    [], // no verb
    ["--component-verb", "tickets", "ready"], // a leading flag
    ["-h"],
    ["--help"],
    ["tickets", "--help"], // help pages are not exempt here
    ["plan", "--help"],
    ["plan", "list"], // runtime verbs
    ["tickets", "list"],
    ["prompts", "list"],
    ["run", "show", "1"],
  ];
  for (const args of refusals) {
    const r = await host.run(ctx, args);
    assert.equal(r.code, 126, JSON.stringify(args));
    assert.ok(r.stderr.trim(), JSON.stringify(args));
    assert.equal(r.stdout, "", JSON.stringify(args));
  }
  assert.equal(existsSync(join(repo, ".luuna")), false);

  // It does not need the stores to exist (for /luuna-init), and runs at the repository root.
  const init = await host.run(f.ctx(sub), ["tickets", "init"]);
  assert.equal(init.code, 0, init.stderr);
  assert.ok(existsSync(join(repo, ".luuna", "missions", "config.yaml")));
  const ready = await host.run(ctx, ["tickets", "ready", "--json"]);
  assert.equal(ready.code, 0, ready.stderr);
  assert.equal(JSON.parse(ready.stdout).count, 0);
  assert.equal((await host.run(ctx, ["tickets", "ready"], { signal: AbortSignal.abort() })).code, 130);
});

test("host.run writes queue behind the lu_* tools' writes to the same checkout; reads do not", { skip: process.platform === "win32" }, async () => {
  const { repo, home } = scratchRepo();
  mkdirSync(join(repo, ".luuna", "missions"), { recursive: true });
  writeFileSync(join(repo, ".luuna", "missions", "config.yaml"), "project: test\n");
  // A stand-in lu: every tickets/intent verb is local, and each run logs when it starts and ends.
  const log = join(home, "calls.log");
  const fake = join(home, "lu");
  writeFileSync(fake, [
    "#!/bin/sh",
    'if [ "$1" = "--component-verb" ]; then case "$2" in tickets|intent) exit 0 ;; esac; exit 1; fi',
    `echo "start $1 $2" >> '${log}'`,
    "sleep 0.5",
    `echo "end $1 $2" >> '${log}'`,
    `echo '{"success": true}'`,
  ].join("\n"), { mode: 0o755 });
  await withEnv({ LU_BIN: fake }, async () => {
    const f = fakePi();
    const host = createLuuna(f.pi);
    const ctx = f.ctx(repo);
    await f.emit("session_start", {}, ctx);
    assert.equal(host.blocked(ctx), undefined);
    writeFileSync(log, "");
    const results = await Promise.all([
      host.run(ctx, ["tickets", "new-issue", "--title", "from the host"]),
      call(f, repo, "lu_tickets", { verb: "new-issue", args: ["--title", "from the tool"] }),
      host.run(ctx, ["tickets", "ready"]),
    ]);
    assert.equal(results[0].code, 0);
    assert.ok(!results[1].isError, results[1].text);
    assert.equal(results[2].code, 0);
    const lines = readFileSync(log, "utf8").trim().split("\n");
    const writes = lines.filter((l) => l.endsWith("new-issue"));
    assert.deepEqual(writes, ["start tickets new-issue", "end tickets new-issue", "start tickets new-issue", "end tickets new-issue"]);
    // The read started while the first write was still running.
    assert.ok(lines.indexOf("start tickets ready") < lines.indexOf("end tickets new-issue"), lines.join("\n"));
  });
});

test("lu_config audits and reads configuration without lu", async () => {
  const { repo } = scratchRepo();
  const f = fakePi();
  luuna(f.pi);
  const audit = await call(f, repo, "lu_config", { action: "audit" });
  assert.match(audit.text, /Luuna configuration in/);
  assert.ok(!audit.isError);
  const refused = await call(f, repo, "lu_config", { action: "read", path: ".luuna/missions/issues.jsonl" });
  assert.ok(refused.isError);
  assert.ok(f.commands.has("luuna-config"));
});

test("no command shadows a prompt template, and the feature modules own their names", async () => {
  const f = fakePi();
  luuna(f.pi);
  const templates = readdirSync(new URL("../prompts/", import.meta.url)).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3));
  for (const name of templates) assert.ok(!f.commands.has(name), `/${name} would shadow prompts/${name}.md`);
  for (const name of ["luuna", "luuna-init", "luuna-sync", "luuna-prime", "luuna-prompt", "luuna-memory", "luuna-repos", "luuna-config"]) {
    assert.ok(f.commands.has(name), `/${name} is registered`);
  }
});
