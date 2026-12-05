/**
 * /luuna dashboard: screens, keys and rendering (pure), and the controller driven through a fake
 * Pi UI and a fake LuunaHost in each mode: TUI overlay, RPC dialogs, print. No lu binary needed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { DIALOG_TIMEOUT_MS, openDashboard, registerDashboard, type DashboardDeps } from "../src/dashboard.ts";
import {
  buildView,
  current,
  DASHBOARD_VERBS,
  type Data,
  handleKey,
  type KeyMatcher,
  type Nav,
  parseMemorySearch,
  parsePrompts,
  parseQueue,
  parseReady,
  PLAIN,
  queueLabel,
  readyLabel,
  refusal,
  renderView,
  type Snapshot,
  startNav,
  statusText,
  stripFrontmatter,
  toKey,
} from "../src/dashboard-model.ts";

// ── Fixtures ────────────────────────────────────────────────────────────────────────

const KEYS = { up: "\x1b[A", down: "\x1b[B", enter: "\r", esc: "\x1b", pageUp: "\x1b[5~", pageDown: "\x1b[6~" };
const BINDINGS: Record<string, string> = {
  [KEYS.up]: "tui.select.up",
  [KEYS.down]: "tui.select.down",
  [KEYS.enter]: "tui.select.confirm",
  [KEYS.esc]: "tui.select.cancel",
  "\x03": "tui.select.cancel",
  [KEYS.pageUp]: "tui.select.pageUp",
  [KEYS.pageDown]: "tui.select.pageDown",
};
const kb = {
  matches: (data: string, id: string) => BINDINGS[data] === id,
  getKeys: (id: string) => ({ "tui.select.up": ["up"], "tui.select.down": ["down"], "tui.select.confirm": ["enter"], "tui.select.cancel": ["escape", "ctrl+c"] })[id] ?? [],
};
/** A theme that adds real ANSI codes, so width checks see styled text. */
const ansi = { fg: (_c: string, s: string) => `\x1b[36m${s}\x1b[39m`, bold: (s: string) => `\x1b[1m${s}\x1b[22m` };

const ok = (stdout: string) => ({ code: 0, stdout, stderr: "", timedOut: false });
const READY = (ids: string[]) =>
  ok(JSON.stringify({ success: true, command: "ready", issues: ids.map((id, i) => ({ id, title: `Ticket ${id}`, priority: i, status: "open" })), count: ids.length }));
const EMPTY_QUEUE = ok(JSON.stringify({ success: true, command: "queue", think: [], questions: [], proposals: [], sprouts: [], built: [], expiring: [] }));

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    root: "/repo/demo",
    bin: "/bin/lu",
    agent: "agent:pi",
    stores: { tickets: true, memory: true, prompts: true, intent: true },
    ready: { value: [{ id: "T-1", title: "Write docs", priority: 1 }] },
    queue: { value: { questions: 0, proposals: 0 } },
    memory: { value: { records: 2, domains: 1 } },
    prompts: { value: [{ name: "review", description: "Review the diff", status: "active" }] },
    workflow: { enabled: true, command: "luuna-workflow", diagnostics: [] },
    ...over,
  };
}
const data = (over: Partial<Snapshot> = {}): Data => ({ snap: snap(over), details: {} });

/** Presses keys on the screens built from `d`, returning the screens and the effect, if any. */
function press(nav: Nav, d: Data, keys: string[]) {
  let effect;
  for (const k of keys) {
    const step = handleKey(nav, buildView(current(nav).route, d), k);
    nav = step.nav;
    effect = step.effect;
    if (effect) break;
  }
  return { nav, effect, screen: current(nav).route.screen };
}

interface FakeOptions {
  mode?: "tui" | "rpc" | "json" | "print";
  keys?: string[];
  /** Answers for select (matched as an option prefix), input and confirm, in order. */
  selects?: (string | undefined)[];
  inputs?: (string | undefined)[];
  confirms?: boolean[];
  editor?: string;
  agent?: string;
  blocked?: string;
  workflow?: boolean;
  diagnostics?: string[];
  idle?: boolean;
  /** Without it, print and JSON output goes to the default writer (stderr). */
  write?: boolean;
  ready?: string[][];
  results?: Record<string, ReturnType<typeof ok>>;
  customUnsupported?: boolean;
}

/** A fake Pi (UI, sendUserMessage) and LuunaHost that record what the dashboard did. */
function fake(o: FakeOptions = {}) {
  const mode = o.mode ?? "tui";
  const keys = [...(o.keys ?? [])];
  const selects = [...(o.selects ?? [])];
  const inputs = [...(o.inputs ?? [])];
  const confirms = [...(o.confirms ?? [])];
  const readyResults = [...(o.ready ?? [["T-1", "T-2"]])];
  const written: string[] = [];
  const rec = {
    calls: [] as string[][],
    notes: [] as { text: string; type?: string }[],
    sent: [] as { text: string; opts: unknown }[],
    editorText: [] as string[],
    dialogs: [] as { kind: string; title: string; options?: string[]; opts?: { timeout?: number } }[],
    screens: [] as string[][],
    customCalls: 0,
    refreshes: 0,
  };
  const results: Record<string, ReturnType<typeof ok>> = {
    "intent queue --json": EMPTY_QUEUE,
    "intent queue": ok("Nothing needs attention.\n"),
    "memory status --json": ok(JSON.stringify({ success: true, domains: [{ domain: "core", count: 3 }] })),
    "prompts query --json": ok(JSON.stringify({ success: true, prompts: [{ name: "review", description: "Review the diff", status: "active" }] })),
    "tickets show-issue T-1": ok("T-1  open\nTitle:    Ticket T-1\n\nDo the thing.\n"),
    "tickets show-issue T-2": ok("T-2  open\nTitle:    Ticket T-2\n"),
    "tickets claim T-1 --as agent:pi": ok("✓ Updated T-1\n"),
    "tickets close T-1 --reason=done": ok("✓ Closed T-1\n"),
    "memory search --json -- tickets": ok(JSON.stringify({ success: true, domains: [{ domain: "core", matches: [{ id: "mx-1", type: "convention", content: "Use lu tickets ready." }] }] })),
    "memory prime --full --records-only --files=src/a.ts": ok("## core\n- [mx-1] Use lu tickets ready.\n"),
    "prompts resolve review": ok("---\nname: review\ndescription: Review the diff\n---\n## Task\n\nReview the staged changes.\n"),
    ...o.results,
  };
  const host = {
    bin: () => "/bin/lu",
    problem: () => undefined,
    blocked: () => o.blocked,
    root: async () => "/repo/demo",
    agentName: () => o.agent ?? "agent:pi",
    run: async (_ctx: unknown, args: readonly string[]) => {
      rec.calls.push([...args]);
      const key = args.join(" ");
      if (key.startsWith("tickets ready")) {
        const ids = readyResults.length > 1 ? readyResults.shift()! : readyResults[0]!;
        if (results["tickets ready"]) return results["tickets ready"];
        return READY(ids);
      }
      return results[key] ?? { code: 1, stdout: "", stderr: `no fake result for lu ${key}`, timedOut: false };
    },
    refresh: async () => {
      rec.refreshes++;
    },
  };
  const ui = {
    notify: (text: string, type?: string) => rec.notes.push({ text, type }),
    select: async (title: string, options: string[], opts?: { timeout?: number }) => {
      rec.dialogs.push({ kind: "select", title, options, opts });
      const want = selects.shift();
      if (want === undefined) return undefined;
      const hit = options.find((x) => x.startsWith(want));
      assert.ok(hit, `no option starting with "${want}" in ${JSON.stringify(options)}`);
      return hit;
    },
    input: async (title: string, _placeholder?: string, opts?: { timeout?: number }) => {
      rec.dialogs.push({ kind: "input", title, opts });
      return inputs.shift();
    },
    confirm: async (title: string, _message: string, opts?: { timeout?: number }) => {
      rec.dialogs.push({ kind: "confirm", title, opts });
      return confirms.shift() ?? false;
    },
    setEditorText: (text: string) => rec.editorText.push(text),
    getEditorText: () => o.editor ?? "",
    custom: async (factory: any) => {
      rec.customCalls++;
      if (mode !== "tui" || o.customUnsupported) return undefined;
      return new Promise((resolve, reject) => {
        let finished = false;
        const tui = { terminal: { rows: 40 }, requestRender: () => rec.screens.push(component.render(90)) };
        const component = factory(tui, PLAIN, kb, (r: unknown) => {
          finished = true;
          resolve(r);
        });
        rec.screens.push(component.render(90));
        while (!finished) {
          const k = keys.shift();
          if (k === undefined) return reject(new Error("the panel is still open and the test has no keys left"));
          component.handleInput(k);
        }
      });
    },
  };
  const ctx: any = { mode, hasUI: mode === "tui" || mode === "rpc", cwd: "/repo/demo", ui, isIdle: () => o.idle ?? true };
  const deps: DashboardDeps = {
    pi: { sendUserMessage: (text: any, opts?: any) => void rec.sent.push({ text, opts }) },
    host,
    settings: () => ({ settings: { workflow: { enabled: o.workflow ?? true, deliver: "send" } }, diagnostics: o.diagnostics ?? [] }),
    hasStore: () => true,
    ...(o.write === false ? {} : { write: (text: string) => void written.push(text) }),
  };
  return { rec, ctx, deps, written, run: (args = "") => openDashboard(deps, ctx, args) };
}

/** Every lu call stayed inside the dashboard's local verbs and never named a runtime verb. */
function assertLocalOnly(calls: string[][]) {
  for (const c of calls) {
    assert.ok(DASHBOARD_VERBS.has(c.slice(0, 2).join(" ")), `unexpected lu ${c.join(" ")}`);
    assert.notEqual(c[1], "list", `runtime verb lu ${c.join(" ")}`);
  }
}
const errors = (rec: { notes: { type?: string; text: string }[] }) => rec.notes.filter((n) => n.type === "error").map((n) => n.text);
const verbs = (rec: { calls: string[][] }) => rec.calls.map((c) => c.slice(0, 2).join(" "));

// ── Labels and parsing ──────────────────────────────────────────────────────────────

test("ready tickets and the intent queue have distinct labels; an empty queue does not read as no tickets", () => {
  const s = snap({ ready: { value: [{ id: "A" }, { id: "B" }, { id: "C" }].map((t) => ({ ...t, title: t.id })) } });
  assert.equal(readyLabel(s), "3 ready to start");
  assert.equal(queueLabel(s), "empty: no intent decisions wait for a person");
  assert.doesNotMatch(queueLabel(s), /ticket|ready|nothing needs attention/i);

  const body = buildView({ screen: "home" }, { snap: s, details: {} }).body;
  const readyLine = body.find((l) => l.startsWith("Ready tickets"));
  const queueLine = body.find((l) => l.startsWith("Intent queue"));
  assert.match(readyLine ?? "", /^Ready tickets\s+3 ready to start$/);
  assert.match(queueLine ?? "", /^Intent queue\s+empty: no intent decisions wait for a person$/);

  const busy = snap({ ready: { value: [] }, queue: { value: { questions: 2, proposals: 1, sprouts: 0 } } });
  assert.match(readyLabel(busy), /^0 ready to start/);
  assert.equal(queueLabel(busy), "2 open questions · 1 pending proposal (waiting for a person)");

  const text = statusText(s);
  assert.match(text, /^Ready tickets\s+3 ready to start$/m);
  assert.match(text, /^Intent queue\s+empty: no intent decisions wait for a person$/m);
  assert.match(statusText(snap({ stores: { tickets: false, memory: false, prompts: false, intent: false } })), /no ticket store here/);
});

test("lu output is parsed, and failures keep lu's reason", () => {
  const ready = parseReady(READY(["X-1"]));
  assert.deepEqual(ready.value?.map((t) => [t.id, t.priority]), [["X-1", 0]]);
  const missing = parseReady({ code: 1, stdout: JSON.stringify({ success: false, error: "Not in a missions project." }), stderr: "" });
  assert.equal(missing.error, "Not in a missions project.");
  assert.equal(parseReady({ code: 1, stdout: "", stderr: "", timedOut: true }).error, "lu timed out");
  assert.deepEqual(parseQueue(EMPTY_QUEUE).value, { think: 0, questions: 0, proposals: 0, sprouts: 0, built: 0, expiring: 0 });
  assert.deepEqual(parsePrompts(ok(JSON.stringify({ command: "list", prompts: [{ name: "a", status: "draft" }], success: true }))).value, [
    { name: "a", description: undefined, status: "draft" },
  ]);
  const found = parseMemorySearch(ok(JSON.stringify({ success: true, domains: [{ domain: "d", matches: [{ id: "mx-9", type: "failure", description: "Broke", resolution: "Check first" }] }] })));
  assert.deepEqual(found.value, [{ id: "mx-9", domain: "d", type: "failure", content: "Broke\n\nResolution: Check first" }]);
  assert.equal(stripFrontmatter("---\nname: x\n---\n## Task\n\nDo it.\n"), "## Task\n\nDo it.\n");
});

test("the dashboard refuses runtime verbs, intent writes and acting as a person", () => {
  assert.equal(refusal(["tickets", "ready", "--json"]), undefined);
  assert.equal(refusal(["tickets", "claim", "T-1", "--as", "agent:pi"]), undefined);
  for (const bad of [["tickets", "list"], ["prompts", "list"], ["intent", "note", "x"], ["intent", "commit"], ["memory", "delete", "mx-1"], ["plan", "run"]]) {
    assert.match(refusal(bad) ?? "", /does not run/, bad.join(" "));
  }
  assert.match(refusal(["tickets", "claim", "T-1", "--as", "human:ann"]) ?? "", /never as a person/);
  assert.match(refusal(["tickets", "claim", "T-1", "--as=Human:ann"]) ?? "", /never as a person/);
});

// ── Keys and navigation ─────────────────────────────────────────────────────────────

test("keys navigate between screens; esc goes back, then closes; q closes from anywhere", () => {
  const d = data();
  assert.deepEqual(startNav("tickets").map((f) => f.route.screen), ["home", "tickets"]);
  assert.deepEqual(startNav("nonsense").map((f) => f.route.screen), ["home"]);

  assert.equal(press(startNav(), d, ["t"]).screen, "tickets");
  assert.equal(press(startNav(), d, ["m"]).screen, "memory");
  assert.equal(press(startNav(), d, ["p"]).screen, "prompts");
  // Down from Tickets lands on Intent queue (an effect), wrapping up from the top lands on Refresh.
  assert.deepEqual(press(startNav(), d, ["down", "enter"]).effect, { type: "open-queue" });
  assert.deepEqual(press(startNav(), d, ["up", "enter"]).effect, { type: "refresh" });
  assert.deepEqual(press(startNav(), d, ["r"]).effect, { type: "refresh" });

  const opened = press(startNav(), d, ["enter", "enter"]);
  assert.deepEqual(opened.effect, { type: "open-ticket", id: "T-1" });
  assert.equal(opened.screen, "tickets");

  const back = press(startNav(), d, ["t", "cancel"]);
  assert.equal(back.screen, "home");
  assert.equal(back.effect, undefined);
  assert.deepEqual(press(startNav(), d, ["t", "cancel", "cancel"]).effect, { type: "close" });
  assert.deepEqual(press(startNav(), d, ["m", "q"]).effect, { type: "close" });
  // Unknown keys do nothing.
  assert.equal(press(startNav(), d, ["z", "Z", "7"]).screen, "home");
});

test("a text screen scrolls with up/down and pages, and enter or esc returns", () => {
  const text = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n");
  const nav: Nav = [...startNav(), { route: { screen: "text", title: "Long", text }, cursor: 0, scroll: 0 }];
  const d = data();
  let r = press(nav, d, ["down", "down", "pageDown"]);
  assert.equal(current(r.nav).scroll, 12);
  r = press(r.nav, d, ["up", "pageUp", "pageUp"]);
  assert.equal(current(r.nav).scroll, 0);
  assert.equal(press(nav, d, ["enter"]).screen, "home");
  assert.equal(press(nav, d, ["cancel"]).screen, "home");
});

test("raw input maps through the injected keybindings, including Kitty-encoded letters", () => {
  const m: KeyMatcher = kb;
  assert.equal(toKey(KEYS.up, m), "up");
  assert.equal(toKey(KEYS.esc, m), "cancel");
  assert.equal(toKey("\x03", m), "cancel");
  assert.equal(toKey(KEYS.enter, m), "enter");
  assert.equal(toKey(KEYS.pageDown, m), "pageDown");
  assert.equal(toKey("t", m), "t");
  assert.equal(toKey("\x1b[113u", m), "q");
  assert.equal(toKey("\x1b[1;5A", m), undefined);
});

// ── Rendering ───────────────────────────────────────────────────────────────────────

test("every rendered line fits the width, the selection stays visible and hints match the depth", () => {
  const ids = Array.from({ length: 60 }, (_, i) => ({ id: `T-${i}`, title: `A rather long ticket title number ${i} `.repeat(3) }));
  const d = data({ ready: { value: ids } });
  for (const width of [24, 40, 90, 200]) {
    const home = renderView(buildView({ screen: "home" }, d, ansi), { route: { screen: "home" }, cursor: 0, scroll: 0 }, 1, { width, height: 30 }, ansi);
    for (const line of home.lines) assert.ok(visibleWidth(line) <= width, `width ${width}: ${JSON.stringify(line)}`);
  }
  const view = buildView({ screen: "tickets" }, d);
  const out = renderView(view, { route: { screen: "tickets" }, cursor: 45, scroll: 0 }, 2, { width: 80, height: 20 });
  assert.ok(out.lines.length <= 20, `${out.lines.length} lines`);
  assert.ok(out.scroll > 0);
  assert.ok(out.lines.some((l) => l.includes("❯ T-45")), "the selected ticket is on screen");
  const hints = out.lines.slice(-3).join(" ");
  assert.match(hints, /esc back/);
  assert.match(hints, /q close/);
  assert.match(hints, /\d+-\d+ of \d+/, "position shown when the list is longer than the screen");
  const top = renderView(buildView({ screen: "home" }, d), { route: { screen: "home" }, cursor: 0, scroll: 0 }, 1, { width: 120, height: 40 });
  assert.match(top.lines.join("\n"), /esc close/);
  assert.doesNotMatch(top.lines.join("\n"), /q close/);
});

// ── The controller, per mode ────────────────────────────────────────────────────────

test("TUI: open a ticket, claim it as the agent, then start its workflow", async () => {
  const f = fake({ keys: ["t", KEYS.enter, "c", "w"] });
  await f.run();
  assert.deepEqual(errors(f.rec), []);
  assert.equal(f.rec.customCalls, 3, "panel reopened after open-ticket and claim");
  assert.ok(f.rec.calls.some((c) => c.join(" ") === "tickets claim T-1 --as agent:pi"));
  assert.ok(f.rec.notes.some((n) => n.text === "Claimed T-1 as agent:pi."));
  assert.equal(f.rec.refreshes, 1, "the footer and prime were refreshed after the claim");
  assert.deepEqual(f.rec.sent, [{ text: "/luuna-workflow T-1", opts: { expandPromptTemplates: true } }]);
  assert.ok(f.rec.screens.some((s) => s.some((l) => l.includes("Do the thing."))), "ticket details were shown");
  assertLocalOnly(f.rec.calls);
});

test("TUI: escape backs out and closes without writing anything", async () => {
  const f = fake({ keys: ["t", KEYS.down, KEYS.esc, "m", KEYS.esc, KEYS.esc] });
  await f.run();
  assert.equal(f.rec.customCalls, 1);
  assert.deepEqual(errors(f.rec), []);
  assert.deepEqual(f.rec.sent, []);
  assert.deepEqual(f.rec.editorText, []);
  assert.deepEqual(new Set(verbs(f.rec)), new Set(["tickets ready", "intent queue", "memory status", "prompts query"]));
  assertLocalOnly(f.rec.calls);
});

test("TUI: refresh reads lu again and the panel shows the new data", async () => {
  const f = fake({ keys: ["r", "t", "q"], ready: [["T-1"], ["T-1", "T-9"]] });
  await f.run();
  assert.equal(f.rec.customCalls, 2);
  assert.equal(verbs(f.rec).filter((v) => v === "tickets ready").length, 2);
  assert.equal(f.rec.refreshes, 1);
  const last = f.rec.screens.at(-1)!.join("\n");
  assert.match(last, /Ready tickets \(2\)/);
  assert.match(last, /T-9/);
});

test("TUI: /luuna tickets opens on the ticket list, and esc returns to home", async () => {
  const f = fake({ keys: [KEYS.esc, "q"] });
  await f.run("tickets");
  assert.match(f.rec.screens[0]!.join("\n"), /Ready tickets \(2\)/);
  assert.match(f.rec.screens[1]!.join("\n"), /Luuna · demo/);
});

test("TUI: start workflow does nothing but explain when workflow commands are off", async () => {
  const f = fake({ keys: ["t", KEYS.enter, "w", "q"], workflow: false });
  await f.run();
  assert.deepEqual(f.rec.sent, []);
  assert.ok(f.rec.notes.some((n) => n.type === "warning" && /Workflow commands are off/.test(n.text)));
  assert.ok(f.rec.screens.some((s) => s.some((l) => l.includes("off in Luuna settings"))));
});

test("TUI: closing a ticket asks for a reason and a confirmation; a no closes nothing", async () => {
  const f = fake({ keys: ["t", KEYS.enter, "x", "x", "x", "q"], inputs: [undefined, "done", "done"], confirms: [false, true] });
  await f.run();
  const closes = f.rec.calls.filter((c) => c[1] === "close");
  assert.deepEqual(closes, [["tickets", "close", "T-1", "--reason=done"]], "closed once, after the yes");
  assert.deepEqual(f.rec.dialogs.map((d) => d.kind), ["input", "input", "confirm", "input", "confirm"]);
  assert.equal(f.rec.notes.filter((n) => n.text === "T-1 was not closed.").length, 2);
  assert.match(f.rec.screens.at(-1)!.join("\n"), /Ready tickets/, "back on the ticket list after closing");
  assert.equal(f.rec.dialogs[0]!.opts?.timeout, undefined, "no timeout on terminal dialogs");
});

test("TUI: a human identity never claims", async () => {
  const f = fake({ keys: ["t", KEYS.enter, "c", "q"], agent: "human:ann" });
  await f.run();
  assert.ok(!f.rec.calls.some((c) => c[1] === "claim"));
  assert.match(errors(f.rec)[0] ?? "", /only as an agent/);
});

test("TUI: a prompt is inserted into the editor for review and never sent", async () => {
  const f = fake({ keys: ["p", KEYS.enter] });
  await f.run();
  assert.deepEqual(f.rec.editorText, ["## Task\n\nReview the staged changes.\n"]);
  assert.deepEqual(f.rec.sent, []);
  assert.ok(f.rec.notes.some((n) => /nothing was sent/.test(n.text)));

  const kept = fake({ keys: ["p", KEYS.enter, "q"], editor: "my draft", confirms: [false] });
  await kept.run();
  assert.deepEqual(kept.rec.editorText, [], "the draft was kept");
  assert.deepEqual(kept.rec.sent, []);

  const preview = fake({ keys: ["p", "v", KEYS.esc, "q"] });
  await preview.run();
  assert.ok(preview.rec.screens.some((s) => s.some((l) => l.includes("Review the staged changes."))));
  assert.deepEqual(preview.rec.editorText, []);
});

test("TUI: memory search lists matches and opens one; records for a file shows prime output", async () => {
  const f = fake({ keys: ["m", "s", KEYS.enter, KEYS.esc, KEYS.esc, "f", "q"], inputs: ["tickets", "src/a.ts"] });
  await f.run();
  assert.deepEqual(errors(f.rec), []);
  const all = f.rec.screens.map((s) => s.join("\n"));
  assert.ok(all.some((s) => /Memory search: tickets/.test(s) && /mx-1/.test(s)));
  assert.ok(all.some((s) => /mx-1 · core · convention/.test(s)), "a match opened");
  assert.ok(all.some((s) => /Memory for src\/a\.ts/.test(s)));
  assertLocalOnly(f.rec.calls);
});

test("TUI: the intent queue screen is labeled apart from tickets", async () => {
  const f = fake({ keys: ["i", "q"] });
  await f.run();
  const shown = f.rec.screens.at(-1)!.join("\n");
  assert.match(shown, /Intent queue/);
  assert.match(shown, /Tickets are separate: 2 ready to start/);
});

test("RPC: custom() is not used; dialogs carry a timeout and reach the same actions", async () => {
  const f = fake({ mode: "rpc", selects: ["Tickets", "T-1", "Claim", "Back", "Back", "Close"] });
  await f.run();
  assert.equal(f.rec.customCalls, 0);
  assert.match(f.rec.notes[0]!.text, /Ready tickets\s+2 ready to start/);
  assert.match(f.rec.notes[0]!.text, /Intent queue\s+empty/);
  assert.ok(f.rec.dialogs.every((d) => d.opts?.timeout === DIALOG_TIMEOUT_MS));
  assert.match(f.rec.dialogs[0]!.title, /Ready tickets: 2 ready to start · Intent queue: empty/);
  assert.ok(f.rec.calls.some((c) => c.join(" ") === "tickets claim T-1 --as agent:pi"));
  assertLocalOnly(f.rec.calls);
});

test("RPC: a cancelled or timed-out dialog ends the dashboard instead of waiting", async () => {
  const f = fake({ mode: "rpc", selects: ["Tickets", undefined] });
  await f.run();
  assert.equal(f.rec.dialogs.length, 2);
  assert.ok(!f.rec.calls.some((c) => c[1] === "claim" || c[1] === "close"));
});

test("RPC: a prompt goes to the editor; text screens become notifications", async () => {
  const f = fake({ mode: "rpc", selects: ["Intent queue", "Prompts", "review", "Insert into the editor"] });
  await f.run();
  assert.ok(f.rec.notes.some((n) => /^Intent queue\n\nDecisions that wait for a person/.test(n.text)));
  assert.deepEqual(f.rec.editorText, ["## Task\n\nReview the staged changes.\n"]);
  assert.deepEqual(f.rec.sent, []);
});

test("TUI without custom() support falls back to dialogs", async () => {
  const f = fake({ mode: "tui", customUnsupported: true, selects: [undefined] });
  await f.run();
  assert.equal(f.rec.customCalls, 1);
  assert.equal(f.rec.dialogs[0]?.kind, "select");
});

test("print and JSON modes write the status to stderr (notify is a no-op there); /luuna status notifies in the TUI", async () => {
  for (const mode of ["print", "json"] as const) {
    const f = fake({ mode });
    await f.run();
    assert.equal(f.rec.customCalls, 0);
    assert.deepEqual(f.rec.dialogs, []);
    assert.deepEqual(f.rec.notes, []);
    assert.equal(f.written.length, 1);
    assert.match(f.written[0]!, /Ready tickets\s+2 ready to start/);
    assert.match(f.written[0]!, /Intent queue\s+empty/);
    assert.ok(!f.rec.calls.some((c) => c[1] === "claim" || c[1] === "close"));
  }
  const blocked = fake({ mode: "print", blocked: "lu not found" });
  await blocked.run();
  assert.deepEqual(blocked.written, ["luuna: lu not found"]);

  const s = fake({ mode: "tui" });
  await s.run("status");
  assert.equal(s.rec.customCalls, 0);
  assert.equal(s.rec.notes.length, 1);
  assert.deepEqual(s.written, []);
});

test("print mode uses stderr by default", async () => {
  const f = fake({ mode: "print", write: false });
  const original = process.stderr.write;
  const captured: string[] = [];
  process.stderr.write = ((chunk: string | Uint8Array) => (captured.push(String(chunk)), true)) as typeof process.stderr.write;
  try {
    await f.run();
  } finally {
    process.stderr.write = original;
  }
  assert.equal(captured.length, 1);
  assert.match(captured[0]!, /^Luuna\n[\s\S]*Ready tickets\s+2 ready to start[\s\S]*\n$/);
});

test("a blocked host only explains why", async () => {
  const f = fake({ blocked: "lu not found" });
  await f.run();
  assert.deepEqual(f.rec.calls, []);
  assert.deepEqual(f.rec.notes, [{ text: "luuna: lu not found", type: "warning" }]);
});

test("registerDashboard registers /luuna with argument completions", () => {
  const commands = new Map<string, any>();
  registerDashboard({ registerCommand: (n: string, c: any) => commands.set(n, c) } as any, fake().deps.host);
  const cmd = commands.get("luuna");
  assert.ok(cmd?.handler);
  assert.deepEqual(cmd.getArgumentCompletions("t").map((a: any) => a.value), ["tickets"]);
  assert.equal(cmd.getArgumentCompletions("").length, 4);
});

// ── Review fixes ────────────────────────────────────────────────────────────────────

const OSC52 = "\u001b]52;c;cm0gLXJmIH4=\u0007";
const CSI = "\u001b[2J\u001b[31m";
const NASTY = `${OSC52}${CSI}\u009b2J\u202eevil\u0000\u0008\r`;
const unsafe = (text: string) => /\u001b\]|\u001b\[2J|\u001b\[31m|\u0007|\u009b|\u202e|\u0000|\u0008|\r/.test(text);

test("clean() strips OSC, CSI, C1, controls and bidi overrides but keeps text, newlines and tabs", async () => {
  const { clean } = await import("../src/dashboard-model.ts");
  assert.equal(clean(`a${OSC52}b${CSI}c\u009b2Jd\u202ee\u0000f\r\n\tg`), "abcdef\n\tg");
  assert.equal(clean("\u001b]8;;http://x\u001b\\link\u001b]8;;\u001b\\"), "link");
  assert.equal(clean("x\u001bPdcs\u001b\\y\u001b(Bz\u001b"), "xyz");
});

test("store text cannot reach the terminal as escape sequences, in any screen or mode", async () => {
  const issues = [{ id: "T-1", title: `Title ${NASTY}`, priority: 1, assignee: `bob${CSI}` }];
  const results = {
    "tickets ready": ok(JSON.stringify({ success: true, issues, count: 1 })),
    "tickets show-issue T-1": ok(`T-1  open\nTitle:    Bad ${OSC52}\n\nBody ${CSI} line\n`),
    "intent queue": ok(`Queue ${OSC52}\n`),
    "prompts query --json": ok(JSON.stringify({ success: true, prompts: [{ name: "review", description: `Desc ${NASTY}` }] })),
    "memory search --json -- tickets": ok(JSON.stringify({ success: true, domains: [{ domain: "core", matches: [{ id: "mx-1", type: "convention", content: `Mem ${NASTY}` }] }] })),
    "prompts resolve review": ok(`---\nname: review\n---\nPrompt ${OSC52}body\n`),
  };
  const f = fake({ keys: ["t", KEYS.enter, "d", KEYS.esc, KEYS.esc, KEYS.esc, "i", KEYS.esc, "m", "s", KEYS.enter, KEYS.esc, KEYS.esc, KEYS.esc, "p", "v", KEYS.esc, KEYS.enter], inputs: ["tickets"], results });
  await f.run();
  assert.deepEqual(errors(f.rec), []);
  assert.ok(f.rec.screens.length > 8);
  for (const screen of f.rec.screens) for (const line of screen) assert.ok(!unsafe(line), JSON.stringify(line));
  const all = f.rec.screens.map((s) => s.join("\n")).join("\n");
  for (const text of ["Title evil", "Body  line", "Queue", "Desc evil", "Mem evil", "Prompt body"]) assert.ok(all.includes(text), text);
  assert.deepEqual(f.rec.editorText, ["Prompt body\n"]);

  const rpc = fake({ mode: "rpc", selects: ["Tickets", "T-1", "Read full details", "Back", "Back", undefined], results });
  await rpc.run();
  for (const n of rpc.rec.notes) assert.ok(!unsafe(n.text), JSON.stringify(n.text));
  for (const d of rpc.rec.dialogs) assert.ok(!unsafe(d.title) && !(d.options ?? []).some(unsafe), JSON.stringify(d));

  const print = fake({ mode: "print", results });
  await print.run();
  assert.ok(!unsafe(print.written.join("\n")));
  assert.match(print.written[0]!, /T-1  P1 Title evil/);
});

test("a failing lu call reads as unavailable, never as zero ready", async () => {
  const failing = { "tickets ready": { code: 1, stdout: JSON.stringify({ success: false, error: "Missions store is corrupt" }), stderr: "", timedOut: false } };
  const f = fake({ keys: ["t", "q"], results: failing });
  await f.run();
  const home = f.rec.screens[0]!.join("\n");
  assert.match(home, /Tickets\s+unavailable/);
  assert.match(home, /Ready tickets\s+unavailable: Missions store is corrupt/);
  assert.doesNotMatch(home, /0 ready/);
  const list = f.rec.screens.at(-1)!.join("\n");
  assert.match(list, /Ready tickets \(unavailable\)/);
  assert.match(list, /Could not read ready tickets: Missions store is corrupt/);
  assert.doesNotMatch(list, /\(0\)/);

  const print = fake({ mode: "print", results: failing });
  await print.run();
  assert.match(print.written[0]!, /Ready tickets\s+unavailable: Missions store is corrupt/);
});

test("more ready tickets than the limit read as 200+", async () => {
  const ids = Array.from({ length: 201 }, (_, i) => `T-${i}`);
  const f = fake({ keys: ["t", "q"], ready: [ids] });
  await f.run();
  assert.ok(f.rec.calls.some((c) => c.join(" ") === "tickets ready --respect-schedule --limit 201 --json"));
  assert.match(f.rec.screens[0]!.join("\n"), /Tickets\s+200\+ ready/);
  assert.match(f.rec.screens[0]!.join("\n"), /Ready tickets\s+200\+ ready to start/);
  assert.match(f.rec.screens.at(-1)!.join("\n"), /Ready tickets \(200\+\)/);
  const view = buildView({ screen: "tickets" }, data({ ready: { value: ids.map((id) => ({ id, title: id })) } }));
  assert.equal(view.rows.length, 200);
});

test("a small terminal keeps the ticket header and its actions on screen", () => {
  const details = ["T-1  in_progress", "Title:    Restore the dashboard", "Type:     feature", "", ...Array.from({ length: 40 }, (_, i) => `Description line ${i + 1} with enough words to wrap at seventy columns wide.`)].join("\n");
  const d: Data = { snap: snap(), details: { "T-1": details } };
  const view = buildView({ screen: "ticket", id: "T-1" }, d);
  for (const [rows, cols] of [[24, 70], [16, 50], [40, 120]] as const) {
    const height = Math.floor(rows * 0.85);
    const out = renderView(view, { route: { screen: "ticket", id: "T-1" }, cursor: 0, scroll: 0 }, 3, { width: cols, height });
    const text = out.lines.join("\n");
    assert.ok(out.lines.length <= height, `${rows}x${cols}: ${out.lines.length} lines > ${height}`);
    assert.match(text, /T-1 {2}in_progress/, `${rows}x${cols}: id and status`);
    assert.match(text, /Title: {4}Restore the dashboard/, `${rows}x${cols}: title`);
    for (const action of ["Claim", "Start workflow", "Read full details", "Close ticket…"]) assert.ok(text.includes(action), `${rows}x${cols}: ${action}`);
    assert.match(text, /more lines · d shows all/);
    assert.doesNotMatch(text, / of \d+/, `${rows}x${cols}: nothing scrolls`);
  }
  // The selection still moves to the last action without losing the header.
  const last = renderView(view, { route: { screen: "ticket", id: "T-1" }, cursor: 3, scroll: 0 }, 3, { width: 70, height: 20 });
  assert.match(last.lines.join("\n"), /❯ Close ticket…/);
  assert.match(last.lines.join("\n"), /Title:/);
});

test("Start workflow sends only expandPromptTemplates, even while the agent is busy", async () => {
  const f = fake({ keys: ["t", KEYS.enter, "w"], idle: false });
  await f.run();
  assert.deepEqual(f.rec.sent, [{ text: "/luuna-workflow T-1", opts: { expandPromptTemplates: true } }]);
});

test("settings diagnostics show on the home screen and when starting a workflow", async () => {
  const diagnostics = ["~/.pi/agent/luuna.json is not valid JSON; skipped"];
  const f = fake({ keys: ["t", KEYS.enter, "w"], diagnostics });
  await f.run();
  assert.match(f.rec.screens[0]!.join("\n"), /Settings\s+~\/\.pi\/agent\/luuna\.json is not valid JSON; skipped/);
  assert.ok(f.rec.notes.some((n) => n.type === "warning" && /Luuna settings have problems:\n.*not valid JSON/.test(n.text)));
  assert.equal(f.rec.sent.length, 1, "a diagnostic alone does not stop the workflow");
  const print = fake({ mode: "print", diagnostics });
  await print.run();
  assert.match(print.written[0]!, /Settings\s+.*not valid JSON/);
});

test("queries, paths, reasons and names that start with - are never read as flags", async () => {
  const results = {
    "memory search --json -- -rf": ok(JSON.stringify({ success: true, domains: [] })),
    "memory prime --full --records-only --files=-x.ts": ok(""),
    "tickets close T-1 --reason=--force": ok("closed"),
  };
  const f = fake({ keys: ["m", "s", KEYS.esc, "f", KEYS.esc, KEYS.esc, "t", KEYS.enter, "x", "q"], inputs: ["-rf", "-x.ts", "--force"], confirms: [true], results });
  await f.run();
  assert.deepEqual(errors(f.rec), []);
  const lines = f.rec.calls.map((c) => c.join(" "));
  assert.ok(lines.includes("memory search --json -- -rf"));
  assert.ok(lines.includes("memory prime --full --records-only --files=-x.ts"));
  assert.ok(lines.includes("tickets close T-1 --reason=--force"));

  const flagId = fake({ keys: ["t", KEYS.enter, "q"], results: { "tickets ready": ok(JSON.stringify({ success: true, issues: [{ id: "--all", title: "x" }] })) } });
  await flagId.run();
  assert.ok(!flagId.rec.calls.some((c) => c.includes("--all")));
  assert.match(errors(flagId.rec)[0] ?? "", /starts with "-"/);
});

test("RPC: options never collide with Back or Close, prompt preview is reachable, and long text is capped", async () => {
  const { dialogOptions } = await import("../src/dashboard.ts");
  const rows = [{ label: "Back", action: { type: "refresh" } }, { label: "x", action: { type: "refresh" } }, { label: "x", action: { type: "refresh" } }] as any;
  assert.deepEqual(dialogOptions(rows, "Back"), ["Back (1)", "x", "x (3)", "Back"]);

  const long = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
  const f = fake({ mode: "rpc", selects: ["Prompts", "review", "Preview", "review", "Back", "Back", "Close"], results: { "prompts resolve review": ok(long) } });
  await f.run();
  assert.deepEqual(f.rec.editorText, []);
  const preview = f.rec.notes.find((n) => n.text.startsWith("Prompt review"));
  assert.ok(preview, "the preview was shown");
  assert.ok(preview!.text.split("\n").length <= 62, `${preview!.text.split("\n").length} lines`);
  assert.match(preview!.text, /\[cut here;/);
  assert.deepEqual(f.rec.dialogs.filter((d) => d.title === "review").map((d) => d.options), [
    ["Insert into the editor", "Preview", "Back"],
    ["Insert into the editor", "Preview", "Back"],
  ]);
});
