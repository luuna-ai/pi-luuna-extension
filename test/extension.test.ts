/**
 * Loads the extension into a stand-in for Pi's ExtensionAPI and drives it like Pi would:
 * session_start, before_agent_start, tool calls and guards, against the real lu binary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { delimiter, join } from "node:path";
import luuna from "../extensions/luuna/index.ts";
import { LU, scratchRepo } from "./helpers.ts";

type Handler = (event: any, ctx: any) => any;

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
  const pi: any = {
    registerTool: (t: any) => tools.set(t.name, t),
    registerCommand: (n: string, c: any) => commands.set(n, c),
    registerFlag: () => {},
    getFlag: () => undefined,
    on: (e: string, h: Handler) => handlers.set(e, [...(handlers.get(e) ?? []), h]),
  };
  const ctx = (cwd: string): any => ({
    cwd,
    hasUI: true,
    isProjectTrusted: () => true,
    signal: undefined,
    ui: {
      setStatus: (k: string, v: string | undefined) => status.set(k, v),
      notify: (text: string) => messages.push(text),
      pasteToEditor: (text: string) => pasted.push(text),
      select: async (_title: string, items: string[]) => selectIndex === undefined ? undefined : items[selectIndex],
      confirm: async (title: string) => (confirms.push(title), confirmAnswer),
    },
  });
  const emit = async (e: string, event: any, c: any) => {
    let last: any;
    for (const h of handlers.get(e) ?? []) last = (await h(event, c)) ?? last;
    return last;
  };
  return { pi, tools, commands, status, confirms, messages, pasted, ctx, emit, select: (n?: number) => { selectIndex = n; }, setConfirm: (v: boolean) => (confirmAnswer = v) };
}

async function call(f: ReturnType<typeof fakePi>, cwd: string, name: string, params: any) {
  const r = await f.tools.get(name).execute("id", params, undefined, undefined, f.ctx(cwd));
  const text = r.content.map((c: any) => c.text).join("");
  return { ...r, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
}

test("full local workflow with no runtime", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const oldHome = process.env.HOME;
  const oldBin = process.env.LU_BIN;
  process.env.LU_BIN = LU;
  process.env.HOME = home;
  process.env.LUUNA_URL = "http://127.0.0.1:4242"; // must be scrubbed before lu runs
  process.env.LUUNA_API_TOKEN = "secret";
  try {
    const f = fakePi();
    luuna(f.pi);
    assert.deepEqual([...f.tools.keys()].sort(), ["lu_intent", "lu_memory", "lu_prompts", "lu_tickets"]);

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
    await f.emit("session_compact", {}, f.ctx(repo));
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
    assert.equal(await block("bash", { command: "lu tickets ready --json" }), undefined);
    assert.equal(await block("bash", { command: "lu plan --help" }), undefined);

    // Nothing was written to HOME: no runtime token, no runtime settings.
    assert.deepEqual(readdirSync(home), []);
    assert.ok(existsSync(join(repo, ".luuna", "missions", "issues.jsonl")));
  } finally {
    if (oldBin === undefined) delete process.env.LU_BIN;
    else process.env.LU_BIN = oldBin;
    process.env.HOME = oldHome;
    delete process.env.LUUNA_URL;
    delete process.env.LUUNA_API_TOKEN;
  }
});

test("without lu the tools explain what is missing", async () => {
  const oldPath = process.env.PATH;
  const oldBin = process.env.LU_BIN;
  process.env.PATH = "/nonexistent";
  delete process.env.LU_BIN;
  try {
    const f = fakePi();
    luuna(f.pi);
    await f.emit("session_start", { reason: "startup" }, f.ctx(process.cwd()));
    assert.match(f.status.get("luuna") ?? "", /lu not found/);
    const r = await call(f, process.cwd(), "lu_tickets", { verb: "ready" });
    assert.ok(r.isError);
    assert.match(r.text, /lu is not available/);
  } finally {
    process.env.PATH = oldPath;
    if (oldBin) process.env.LU_BIN = oldBin;
  }
});

const realLu = { skip: !LU && "lu not found" };
function native(cwd: string, args: string[]) {
  return execFileSync(LU!, args, { cwd, encoding: "utf8" });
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
    const opts = { sections: { luuna: "stale" } };
    await f.emit("before_agent_start", { systemPromptOptions: opts }, f.ctx(cwd));
    return opts.sections.luuna;
  };
  const initial = await context(src);
  native(repo, ["tickets", "new-issue", "--title", "Created outside Pi"]);
  assert.doesNotMatch(initial, /Created outside Pi/);
  assert.match(await context(src), /Created outside Pi/);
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

test("interactive commands honor cancellation, claim once, resolve prompts and isolate portfolio reads", realLu, async () => {
  const { repo } = scratchRepo();
  const second = scratchRepo().repo;
  const f = fakePi();
  luuna(f.pi);
  await f.emit("session_start", {}, f.ctx(repo));
  const command = (name: string, arg = "") => f.commands.get(name).handler(arg, f.ctx(repo));
  await command("luuna-init");
  await command("luuna-init");
  assert.equal(f.confirms.length, 1);
  const created = JSON.parse(native(repo, ["tickets", "new-issue", "--title", "First checkout", "--json"]));
  native(repo, ["prompts", "create", "--name", "audit", "--section", "task=Check the staged changes"]);
  f.select(undefined);
  await command("luuna-prompt");
  await command("luuna-ticket");
  assert.equal(f.pasted.length, 0);
  assert.equal(JSON.parse(native(repo, ["tickets", "ready", "--json"])).count, 1);
  f.select(0);
  await command("luuna-prompt");
  assert.deepEqual(f.pasted, ["Check the staged changes"]);
  await command("luuna-ticket");
  assert.ok(f.pasted.at(-1)?.includes(created.id));
  assert.match(native(repo, ["tickets", "show-issue", created.id, "--json"]), /agent:pi/);
  await command("luuna-ticket");
  assert.equal(f.pasted.length, 2);
  native(second, ["tickets", "init"]);
  native(second, ["tickets", "new-issue", "--title", "Only in second checkout"]);
  const before = process.env.LUUNA_PI_REPOS;
  try {
    process.env.LUUNA_PI_REPOS = [repo, second, join(second, "missing")].join(delimiter);
    await command("luuna-repos");
    assert.match(f.messages.at(-1)!, /Only in second checkout/);
    assert.match(f.messages.at(-1)!, /directory unavailable/);
    assert.equal(f.messages.at(-1)!.split(realpathSync(repo)).length, 2);
    assert.doesNotMatch((await call(f, repo, "lu_tickets", { verb: "query" })).text, /Only in second checkout/);
  } finally {
    if (before === undefined) delete process.env.LUUNA_PI_REPOS;
    else process.env.LUUNA_PI_REPOS = before;
  }
});

test("sync commits only the four store paths and honors linked worktree ownership", realLu, async () => {
  const { repo, home } = scratchRepo();
  const f = fakePi();
  luuna(f.pi);
  await f.emit("session_start", {}, f.ctx(repo));
  const command = (name: string, cwd = repo) => f.commands.get(name).handler("", f.ctx(cwd));
  await command("luuna-init");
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
  const untrusted = { ...f.ctx(repo), isProjectTrusted: () => false };
  await f.emit("session_start", {}, untrusted);
  const result = await f.tools.get("lu_tickets").execute("id", { verb: "init" }, undefined, undefined, untrusted);
  assert.ok(result.isError);
  assert.equal(existsSync(join(repo, ".luuna")), false);
  assert.equal((await f.emit("tool_call", { toolName: "bash", input: { command: "lu prime" } }, untrusted)).block, true);
  await f.emit("session_start", {}, f.ctx(repo));
  for (const command of ["env FOO=1 lu tickets sync", "lu intent adopt example", "lu memory delete x"]) {
    assert.equal((await f.emit("tool_call", { toolName: "bash", input: { command } }, f.ctx(repo))).block, true);
  }
  assert.ok((await call(f, repo, "lu_memory", { verb: "sync" })).isError);
  native(repo, ["memory", "init"]);
  f.setConfirm(false);
  const declined = await call(f, repo, "lu_memory", { verb: "doctor", args: ["--fix"] });
  assert.ok(declined.isError);
  assert.match(declined.text, /declined/);
});
