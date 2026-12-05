/**
 * Loads the extension into a stand-in for Pi's ExtensionAPI and drives it like Pi would:
 * session_start, before_agent_start, tool calls and guards, against the real lu binary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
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
    signal: undefined,
    ui: {
      setStatus: (k: string, v: string | undefined) => status.set(k, v),
      notify: () => {},
      confirm: async (title: string) => (confirms.push(title), confirmAnswer),
    },
  });
  const emit = async (e: string, event: any, c: any) => {
    let last: any;
    for (const h of handlers.get(e) ?? []) last = (await h(event, c)) ?? last;
    return last;
  };
  return { pi, tools, commands, status, confirms, ctx, emit, setConfirm: (v: boolean) => (confirmAnswer = v) };
}

async function call(f: ReturnType<typeof fakePi>, cwd: string, name: string, params: any) {
  const r = await f.tools.get(name).execute("id", params, undefined, undefined, f.ctx(cwd));
  const text = r.content.map((c: any) => c.text).join("");
  return { ...r, text, json: (() => { try { return JSON.parse(text); } catch { return undefined; } })() };
}

test("full local workflow with no runtime", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const oldHome = process.env.HOME;
  process.env.HOME = home;
  process.env.LUUNA_URL = "http://127.0.0.1:4242"; // must be scrubbed before lu runs
  process.env.LUUNA_API_TOKEN = "secret";
  try {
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
