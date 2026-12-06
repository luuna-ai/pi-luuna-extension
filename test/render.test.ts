import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { Frame, Lines, bullets, progressBar, phaseBar, plainTheme, relTime, shortenIds, stateLook, wrap, type Th } from "../src/render.ts";
import { callLine, failureOf, resultCard, resultLines, splitReason } from "../src/runtime-render.ts";
import { cardLines, parseRuns, runsListing, widgetLines } from "../src/runtime-watch.ts";

/** Tags colors so tests can see them: fg("error", "x") -> "<error>x</error>". */
const tagged: Th = { fg: (c, t) => `<${c}>${t}</${c}>`, bold: (t) => `<b>${t}</b>` };
const strip = (s: string) => s.replace(/<\/?[a-zA-Z]+>/g, "");
const UUID36 = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const noUuid = (lines: string[]) => {
  for (const l of lines) assert.doesNotMatch(l, UUID36, `full UUID in human output: ${l}`);
};

const RUN = "7ab93004-c812-4838-ba54-9225fb14ebc4";
const TICKET = "ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5";
const NOW = Date.parse("2026-12-06T12:00:00Z");

test("shortenIds replaces UUIDs (with kind prefixes) and sha256 hashes", () => {
  assert.equal(shortenIds(`run follow ${RUN} for ${TICKET}`), "run follow 7ab93004 for a1036a1b");
  assert.equal(shortenIds(`sha256:${"ab".repeat(32)}`), "abababab");
});

test("callLine: one tidy line, verb in accent, short id", () => {
  const line = callLine({ args: ["run", "follow", RUN] }, tagged);
  assert.equal(strip(line), "◆ luuna · follow run 7ab93004");
  assert.match(line, /<accent><b>follow run<\/b><\/accent>/);
  assert.equal(strip(callLine({ args: ["scout", TICKET, "--json"] }, tagged)), "◆ luuna · scout a1036a1b");
  assert.equal(strip(callLine({ dogfood: { title: "Runtime stalls" } }, tagged)), "◆ luuna · dogfood Runtime stalls");
});

test("follow result: state header, phase bar, PR highlighted", () => {
  const phases = { scout: "done", plan: "done", implement: "done", validate: "done", review: "done", repair: "pending", publish: "done" };
  const lines = resultLines(
    { text: "", details: { state: { run: RUN, phases, events: 12, elapsedMs: 754_000, costUsd: 1.23 }, ended: true, pr: "https://github.com/o/r/pull/7" }, expanded: false, isPartial: false },
    tagged,
  );
  noUuid(lines);
  assert.equal(strip(lines[0]!), "✓ run 7ab93004 succeeded 12m34s · $1.23");
  assert.match(lines[0]!, /<success>✓<\/success>/);
  assert.equal(strip(lines[1]!), "  scout ✓ › plan ✓ › implement ✓ › validate ✓ › review ✓ › publish ✓");
  assert.match(strip(lines[2]!), /━{16} 6\/6/);
  assert.match(lines[3]!, /<accent>https:\/\/github.com\/o\/r\/pull\/7<\/accent>/);
});

test("follow result while streaming shows the active phase", () => {
  const phases = { scout: "done", plan: "done", implement: "active", validate: "pending", review: "pending", repair: "pending", publish: "pending" };
  const lines = resultLines({ text: "", details: { state: { run: RUN, phases, events: 3 } }, expanded: false, isPartial: true }, tagged);
  assert.match(strip(lines[0]!), /^◐ run 7ab93004 following/);
  assert.match(strip(lines[1]!), /implement ◐ › validate ·/);
});

test("failures: a headline, a dimmed why, a fix line; never a paragraph", () => {
  const text = [
    `lu run validate ${RUN} failed (exit 2).`,
    "check npm-test blocked: missing dependency @earendil-works/pi-tui. The candidate worktree has no node_modules; the recipe runs npm test without installing. The baseline passed because the main checkout has a symlink.",
    `Next: lu_runtime {args:["run","audit","${RUN}"]}`,
  ].join("\n");
  const f = failureOf(text);
  assert.equal(f.headline, "npm-test blocked: missing dependency @earendil-works/pi-tui");
  assert.equal(f.fix, "lu run audit 7ab93004");
  const lines = resultLines({ text, details: {}, isError: true, expanded: false, isPartial: false }, tagged);
  noUuid(lines);
  assert.match(lines[0]!, /<error>✗ <\/error>/);
  assert.ok(lines.length <= 6, lines.join("\n"));
  assert.ok(lines.slice(1, -1).every((l) => l.includes("<dim>")));
  assert.equal(strip(lines.at(-1)!), "  fix: lu run audit 7ab93004");
  for (const l of lines) assert.ok(strip(l).length <= 110, l);
});

test("scouting: one row per scout, then the plan and its approval", () => {
  const json = {
    id: "scouting-0f0f0f0f-1111-2222-3333-444444444444", state: "settled", ticket_id: TICKET,
    scouts: [{ area: "src/runtime", state: "succeeded" }, { area: "docs", state: "failed", reason: "no files matched" }],
    plan_id: "plan-12345678-1111-2222-3333-444444444444", plan_hash: `sha256:${"cd".repeat(32)}`,
  };
  const lines = resultLines({ text: "", details: { args: ["scouting", json.id], json }, expanded: false, isPartial: false }, tagged).map(strip);
  noUuid(lines);
  assert.match(lines[0]!, /scouting 0f0f0f0f/);
  assert.match(lines[1]!, /✓\s+src\/runtime/);
  assert.match(lines[2]!, /✗\s+docs\s+no files matched/);
  assert.match(lines[3]!, /plan 12345678 hash cdcdcdcd · not approved yet/);
});

test("plan: hash8, base8, a path tree, criteria bullets, budget", () => {
  const json = {
    id: "plan-12345678-1111-2222-3333-444444444444", revision: 2, hash: `sha256:${"ef".repeat(32)}`, base_commits: { luuna: "0e97a2d1234567" },
    tasks: [{ paths: ["src/a.ts", "src/b.ts"], acceptance_criteria: ["a works", "b works"] }],
    budgets: { max_workers: 2, max_attempts: 3, timeout_seconds: 1800, cost_usd_micros: 5_000_000 },
  };
  const lines = resultLines({ text: "", details: { args: ["plan", "show", json.id], json }, expanded: false, isPartial: false }, tagged).map(strip);
  noUuid(lines);
  assert.match(lines[0]!, /plan 12345678 rev 2 · hash efefefef · base 0e97a2d1/);
  assert.ok(lines.includes("  ├─ src/a.ts") && lines.includes("  └─ src/b.ts"), lines.join("\n"));
  assert.ok(lines.includes("  • a works"));
  assert.equal(lines.at(-1), "  approve: lu approve-policy 12345678");
  assert.match(lines.at(-2)!, /budget \$5\.00 · 2 workers · 3 attempts · 30m/);
});

test("candidate: a checks table", () => {
  const json = {
    evidence: {
      status: "failed", candidate: { hash: "sha256:" + "11".repeat(32), plan_hash: "sha256:" + "22".repeat(32) },
      results: [
        { recipe_id: "typecheck", status: "passed", started_at: "2026-12-06T11:00:00Z", finished_at: "2026-12-06T11:00:12Z" },
        { recipe_id: "npm-test", status: "blocked", reason: "missing dependency @earendil-works/pi-tui" },
      ],
    },
  };
  const lines = resultLines({ text: "", details: { args: ["run", "candidate", RUN], json }, expanded: false, isPartial: false }, tagged).map(strip);
  assert.match(lines[0]!, /✗ candidate 11111111 failed plan 22222222/);
  assert.match(lines[1]!, /── Checks/);
  assert.match(lines[2]!, /├─ ✓\s+typecheck\s+passed\s+12s/);
  assert.match(lines[3]!, /└─ ⊘\s+npm-test\s+blocked\s+missing dependency/);
});

test("approval: policy is success, delegation is a marked warning", () => {
  const policy = resultLines({ text: "", details: { args: ["approve-policy", "plan-12345678-1111-2222-3333-444444444444"], json: {} }, expanded: false, isPartial: false }, tagged);
  assert.match(policy[0]!, /<success>✓ approved by policy<\/success>/);
  noUuid(policy);
  const del = resultLines({ text: "", details: { args: ["plan", "approve", "p1", "--hands-off"], json: {}, delegated: "approved by delegation (agent:pi for brodynelly)" }, expanded: false, isPartial: false }, tagged);
  assert.match(del[0]!, /<warning>⚠ approved by delegation \(agent:pi for brodynelly\)<\/warning>/);
});

test("dogfood: a small card", () => {
  const lines = resultLines({ text: "Filed dogfood ticket pi-luuna-extension-5d64: Runtime stalls", details: { id: "pi-luuna-extension-5d64" }, expanded: false, isPartial: false }, tagged);
  assert.equal(strip(lines[0]!), "🐞 filed pi-luuna-extension-5d64 · Runtime stalls");
});

test("widget: a counts header, titles instead of ticket ids, waiting dimmed with what it waits for, +N more", () => {
  const raw = [
    { id: `workflow-${RUN}`, state: "implementing", metadata: { kind: "workflow", ticket_id: TICKET }, created_at: "2026-12-06T11:57:00Z" },
    ...Array.from({ length: 7 }, (_, i) => ({ id: `workflow-0${i}0fab04-1111-2222-3333-444444444444`, state: "plan_ready", metadata: { kind: "workflow", ticket_id: TICKET }, created_at: "2026-12-06T11:51:00Z" })),
  ];
  const titles = new Map([[TICKET, "Readable runtime output in Pi"]]);
  const lines = widgetLines(parseRuns(raw), NOW, tagged, titles)!;
  noUuid(lines);
  assert.equal(strip(lines[0]!), "◆ luuna · ◐ 1 executing · ◌ 7 waiting");
  assert.match(strip(lines[1]!), /◐\s+7ab93004\s+workflow\s+Readable runtime output in Pi\s+implementing\s+3m/);
  assert.match(strip(lines[2]!), /◌\s+\d+fab04\s+workflow\s+Readable runtime output in Pi\s+plan ready, needs approval\s+9m/);
  assert.match(lines[2]!, /<dim>/);
  assert.equal(lines.length, 7);
  assert.match(strip(lines[6]!), /\+3 more/);
  noUuid(runsListing(parseRuns(raw), NOW).split("\n"));
});

test("run card: same language; delegation marked", () => {
  const lines = cardLines({ id: `workflow-${RUN}`, kind: "workflow", state: "published", outcome: "success", prUrl: "https://x/pull/1", delegation: "approved by delegation (agent:pi for brodynelly)", title: "Readable output", at: 0 }, tagged).map(strip);
  noUuid(lines);
  assert.equal(lines[0], "✓ run 7ab93004 · workflow · published");
  assert.ok(lines.includes("  ⇡ https://x/pull/1 (merge is yours)"));
  assert.ok(lines.some((l) => l.includes("⚠ plan approved by delegation")));
  assert.equal(lines.at(-1), "  audit: lu run audit 7ab93004");
});

test("helpers: relTime, wrap, bullets, stateLook, width truncation", () => {
  assert.equal(relTime("2026-12-06T11:51:00Z", NOW), "9m");
  assert.equal(relTime(undefined, NOW), "");
  assert.ok(wrap("a ".repeat(100), 20).every((l) => l.length <= 20));
  assert.deepEqual(bullets("One. Two; three. Four. Five.", 3), ["• One", "• Two", "• three", "… 2 more"]);
  assert.equal(stateLook("plan_ready").icon, "◌");
  assert.equal(stateLook("testing_blocked").icon, "⊘");
  assert.equal(stateLook("failed").icon, "✗");
  assert.equal(phaseBar({ scout: "done", repair: "pending", publish: "pending" }, plainTheme), "scout ✓ › publish ·");
  const out = new Lines(["x".repeat(200)]).render(40);
  assert.ok(out[0]!.length <= 40 + 10);
});

test("frame: head in the top edge, foot in the bottom edge, error border only on failure, width-clamped", () => {
  const card = { head: "✓ run 7ab93004", body: ["├─ ✓ scout", "\u0001section:Checks", "x".repeat(200)], foot: "1/1 phases" };
  const out = new Frame(card, tagged).render(50).map(strip);
  assert.match(out[0]!, /^╭─ ✓ run 7ab93004 ─+╮$/);
  assert.match(out[1]!, /^│ ├─ ✓ scout +│$/);
  assert.match(out[2]!, /^├─ Checks ─+┤$/);
  assert.match(out.at(-1)!, /^╰─ 1\/1 phases ─+╯$/);
  for (const l of new Frame(card, plainTheme).render(50)) assert.equal(visibleWidth(l), 50, l);
  assert.match(new Frame(card, tagged).render(50)[0]!, /<borderMuted>/);
  assert.match(new Frame({ ...card, tone: "error" }, tagged).render(50)[0]!, /<error>╭/);
  assert.deepEqual(new Frame(card, plainTheme).render(20).length, 5, "narrow: plain fallback lines");
  assert.equal(strip(progressBar(3, 6, tagged, 6)), "━━━─── 3/6");
});

test("failure card: red frame, why in the body, fix in the bottom edge", () => {
  const text = `lu run validate ${RUN} failed (exit 2).\ncheck npm-test blocked: missing dependency x. The worktree has no node_modules.\nNext: lu_runtime {args:["run","audit","${RUN}"]}`;
  const card = resultCard({ text, details: {}, isError: true, expanded: false, isPartial: false }, tagged);
  assert.equal(card.tone, "error");
  assert.equal(card.foot, "fix: lu run audit 7ab93004");
  const out = new Frame(card, tagged).render(80).map(strip);
  noUuid(out);
  assert.match(out.at(-1)!, /^╰─ fix: lu run audit 7ab93004 ─+╯$/);
});

test("collapsed lists walk a window with the expand hint", () => {
  const json = { id: "scouting-1", state: "settled", scouts: Array.from({ length: 8 }, (_, i) => ({ area: `a${i}`, state: "succeeded" })) };
  const lines = resultLines({ text: "", details: { args: ["scouting", "scouting-1"], json }, expanded: false, isPartial: false, hint: "ctrl+o to expand" }, plainTheme);
  assert.ok(lines.some((l) => l.includes("… 3 more (ctrl+o to expand)")), lines.join("\n"));
  const all = resultLines({ text: "", details: { args: ["scouting", "scouting-1"], json }, expanded: true, isPartial: false }, plainTheme);
  assert.ok(all.some((l) => l.includes("└─ ✓ a7")));
});

test("U1: refusals never render with a check mark", () => {
  const text = "`lu run scouting 41965dbf` is not an allowlisted runtime verb. Closest valid forms: lu scouting <scouting-id>.\nretry: {\"args\":[\"scouting\",\"41965dbf\"]}";
  const card = resultCard({ text, details: { refused: "not-allowlisted" }, expanded: false, isPartial: false }, plainTheme);
  assert.match(card.head, /^⚠ refused lu run scouting 41965dbf is not an allowlisted runtime verb/);
  assert.equal(card.foot, "try: lu scouting 41965dbf");
  // An error the host flags only through the render context is still an error.
  const err = resultLines({ text: "something broke", details: {}, isError: true, expanded: false, isPartial: false }, plainTheme);
  assert.match(err[0]!, /^✗ /);
  for (const c of [card.head, ...err]) assert.doesNotMatch(c, /✓/);
});

test("U2: a baseline run shows its checks and real duration, not workflow phases", () => {
  const phases = { scout: "pending", plan: "pending", implement: "pending", validate: "failed", review: "pending", repair: "pending", publish: "pending" };
  const st = { run: RUN, kind: "baseline", phases, events: 4, elapsedMs: 95_000, checks: { typecheck: { status: "passed", ms: 12_000 }, "npm-test": { status: "failed", reason: "exit code 1", ms: 80_000 } } };
  const lines = resultLines({ text: "", details: { state: st, ended: true }, expanded: false, isPartial: false }, plainTheme);
  noUuid(lines);
  assert.match(lines[0]!, /^✗ baseline 7ab93004 failed 1m35s/);
  assert.ok(!lines.some((l) => /scout|implement|━/.test(l)), lines.join("\n"));
  assert.match(lines[1]!, /├─ ✓\s+typecheck\s+passed\s+12s/);
  assert.match(lines[2]!, /└─ ✗\s+npm-test\s+failed \(exit 1\)\s+1m20s/);
  const sc = resultLines({ text: "", details: { state: { run: RUN, kind: "scouting", phases, events: 2, scouts: { code: { state: "succeeded" }, risk: { state: "failed", reason: "touches ship gate" } } }, ended: true }, expanded: false, isPartial: false }, plainTheme);
  assert.match(sc[1]!, /├─ ✓\s+code/);
  assert.match(sc[2]!, /└─ ✗\s+risk\s+failed \(touches ship gate\)/);
});

test("U3: a long stop reason becomes one row per check plus one fix line", () => {
  const reason = "npm-ci: Failed (exit code 1); npm-test: Blocked (missing dependency @earendil-works/pi-tui). Install the dependency in the recipe, then rerun the baseline. See the recipe docs for details.";
  const split = splitReason(reason);
  assert.deepEqual(split.checks.map((c) => [c.name, c.state, c.detail]), [["npm-ci", "failed", "exit code 1"], ["npm-test", "blocked", "missing dependency @earendil-works/pi-tui"]]);
  const phases = { scout: "pending", plan: "pending", implement: "pending", validate: "failed", review: "pending", repair: "pending", publish: "pending" };
  const lines = resultLines({ text: "", details: { state: { run: RUN, kind: "baseline", phases, events: 3, stopped: reason }, ended: true }, expanded: false, isPartial: false }, plainTheme);
  assert.match(lines[1]!, /├─ ✗\s+npm-ci\s+failed \(exit 1\)/);
  assert.match(lines[2]!, /└─ ⊘\s+npm-test\s+blocked: missing dependency @earendil-works\/pi-tui/);
  assert.equal(lines[3], "  fix: Install the dependency in the recipe, then rerun the baseline");
  assert.ok(!lines.some((l) => l.includes("See the recipe docs")), "the rest is behind expand");
});

test("U5: common wrong forms map to the real verb; other refusals end with the exact retry", async () => {
  const { aliasOf, usageProblem } = await import("../src/runtime-usage.ts");
  assert.deepEqual(aliasOf(["run", "scouting", "41965dbf"])?.args, ["scouting", "41965dbf"]);
  assert.match(aliasOf(["run", "scouting", "41965dbf"])!.note, /Ran `lu scouting 41965dbf`, the real form of `lu run scouting`/);
  assert.deepEqual(aliasOf(["run", "baselines"])?.args, ["baselines"]);
  assert.deepEqual(aliasOf(["approval-policy", "show", "luuna"])?.args, ["approval-policy", "luuna"]);
  assert.deepEqual(aliasOf(["plan", "approve-policy", "p1"])?.args, ["approve-policy", "p1"]);
  assert.equal(aliasOf(["scouting", "x"]), undefined, "valid calls are not aliased");
  const refused = usageProblem(["scoutings", "41965dbf"])!;
  const retry = refused.split("\n").at(-1)!;
  assert.match(retry, /^retry: /);
  assert.deepEqual(JSON.parse(retry.slice(7)), { args: ["scouting", "41965dbf"] });
});

/** Replay real `lu run events --json` through the follow state, as `lu run follow` would stream them. */
async function replay(events: any[], runId: string) {
  const { applyEvent, newFollowState } = await import("../src/runtime-tools.ts");
  const st = newFollowState(runId);
  for (const e of events) applyEvent(st, { seq: e.sequence, kind: e.type, at: e.timestamp, payload: e.payload });
  return st;
}

test("real data: a failed baseline shows ✗ npm-ci and ⊘ npm-test, one fix line, no workflow phases", async () => {
  const { REAL3 } = await import("./real-runtime-json-3.ts");
  const st = await replay(REAL3.baselineFailedEvents!, "00c76809-28c5-4488-ab6b-673d89cc06d5");
  assert.equal(st.kind, "baseline");
  assert.deepEqual(Object.keys(st.checks!), ["npm-ci", "npm-test"]);
  const lines = resultLines({ text: "", details: { state: st, ended: true }, expanded: false, isPartial: false }, plainTheme);
  noUuid(lines);
  assert.match(lines[0]!, /^✗ baseline 00c76809 failed/);
  assert.match(lines[1]!, /├─ ✗\s+npm-ci\s+failed \(exit 1\)/);
  assert.match(lines[2]!, /└─ ⊘\s+npm-test\s+blocked: missing dependency @earendil-works\/pi-tui 5s/);
  const fix = lines.find((l) => l.trim().startsWith("fix:"))!;
  assert.match(fix, /fix: add a dependency-preparation recipe before the tests in the manifest$/);
  assert.equal(lines.filter((l) => l.trim().startsWith("fix:")).length, 1);
  assert.ok(!lines.some((l) => /scout|implement|━/.test(l)), lines.join("\n"));
  assert.ok(lines.length <= 6, lines.join("\n"));
  // The rest of the runtime's reason is behind expand.
  const all = resultLines({ text: "", details: { state: st, ended: true }, expanded: true, isPartial: false }, plainTheme);
  assert.ok(all.join(" ").replace(/\s+/g, " ").includes("lu repos tidy --stash"), all.join("\n"));
});

test("real data: a passed baseline shows its checks with real durations", async () => {
  const { REAL3 } = await import("./real-runtime-json-3.ts");
  const st = await replay(REAL3.baselinePassedEvents!, "cba0ad6f-0000-0000-0000-000000000000");
  const lines = resultLines({ text: "", details: { state: st, ended: true }, expanded: false, isPartial: false }, plainTheme);
  assert.match(lines[0]!, /^✓ baseline cba0ad6f succeeded/);
  assert.match(lines[1]!, /├─ ✓\s+npm-install\s+passed 20s/);
  assert.match(lines[2]!, /└─ ✓\s+npm-test\s+passed 6s/);
  assert.match(lines.at(-1)!, /2\/2 passed/);
});

test("real data: a settled scouting shows its scouts (valid/invalid) and the policy-approved plan", async () => {
  const { REAL3 } = await import("./real-runtime-json-3.ts");
  const st = await replay(REAL3.scoutingSettledEvents!, "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a");
  assert.equal(st.kind, "scouting");
  const lines = resultLines({ text: "", details: { state: st, ended: true }, expanded: false, isPartial: false }, plainTheme);
  noUuid(lines);
  assert.match(lines[0]!, /^✓ scouting 41965dbf succeeded .*\$0\.29/);
  assert.ok(lines.some((l) => /✓\s+expertise\s+valid 1m07s/.test(l)), lines.join("\n"));
  assert.ok(lines.some((l) => /✗\s+code-paths\s+invalid \(proposal\.paths\[18\] is not a relative path\)/.test(l)), lines.join("\n"));
  assert.ok(lines.some((l) => /plan 153f4c95 hash 57005e6f ✓ approved by policy/.test(l)), lines.join("\n"));
});

test("U4: the widget cuts the title, never the state", () => {
  const raw = [{ id: "workflow-040fab04-1111-2222-3333-444444444444", state: "plan_ready", metadata: { kind: "workflow", ticket_id: "t1" }, created_at: "2026-12-06T11:51:00Z" }];
  const titles = new Map([["t1", "README: how to try a working copy of the extension from a checkout"]]);
  for (const w of [60, 72, 90]) {
    const lines = widgetLines(parseRuns(raw), NOW, plainTheme, titles, 5, w)!;
    assert.ok(lines[1]!.length <= w, `${w}: ${lines[1]}`);
    assert.match(lines[1]!, /plan ready, needs approval\s+9m$/, `${w}: ${lines[1]}`);
    assert.match(lines[1]!, /README/);
  }
});
