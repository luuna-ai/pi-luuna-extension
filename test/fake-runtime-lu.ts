/**
 * A fake `lu` that serves canned runtime JSON, for runtime-mode tests. Never test against the real runtime.
 *
 *   import { fakeRuntimeLu } from "./fake-runtime-lu.ts";
 *   const fake = fakeRuntimeLu({ policy: "refused" });   // options are all optional
 *   const client = createRuntimeClient({ cwd: fake.dir, luBin: fake.bin });
 *   ... fake.calls()  // every argv the fake received, oldest first (string[][])
 *   fake.set({ runs: [...] })  // replace part of the state between calls
 *
 * It is a Node script (`#!/usr/bin/env node`) written to a temp dir with a state.json beside it.
 * Served verbs (each also answers without --json with a short text line):
 *   health --json                -> FAKE_HEALTH (or `health` option); exit 1 when `down: true`
 *   run list --json              -> state.runs (FAKE_RUNS by default)
 *   run show <id> --json         -> the run with that id, or exit 1 "run not found"
 *   run follow <id> [--after N] --json -> JSON lines of state.events[id] with sequence > N,
 *                                   then {"run_id","state","last_sequence","events_followed"}
 *   plan show <plan> --json      -> FAKE_PLAN with that id
 *   scout <ticket> ... --json    -> {"ticket_id","scouting_id","state":"running"}
 *   approve-policy <plan> --json -> approved, or refused with failing rules (exit 1) when policy: "refused"
 *   baselines <project> --json   -> state.baselines
 *   plan approve <plan> --acknowledge-hash H --approved-by N --json -> {plan_id,state:"approved",approved_by,hash};
 *                                   exit 1 "hash mismatch" unless H === state.plan.hash (FAKE_PLAN.hash)
 *   publication <run> --json     -> state.publication, or {run_id,state:"published",pr_url:".../pull/7"}
 *   run artifact <run> <name>    -> plain text state.artifacts[name] (FAKE_ARTIFACTS), exit 1 if missing
 *   tickets create <project> --title T --intent I --label L --json -> {id:"ticket-fake-N",project_id,...};
 *                                   exit 1 "project not found: <p>" unless <p> is in state.projects
 *   tickets list <project> --json -> state.tickets of that project (each {id,project_id,title,intent,labels,status})
 *   tickets search <query> --json -> state.localTickets whose description contains the query (local store)
 *   tickets new-issue --title T --description D --labels L --json -> {id:"local-fake-N",...} into state.localTickets
 * FAKE_FAILED_RUN_ID follows FAKE_FAILED_EVENTS: validation.failed {check,artifact}, then run.failed.
 * Anything else: exit 2 with "fake lu: unsupported <args>" on stderr.
 */
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const FAKE_RUN_ID = "run-fake-1";
export const FAKE_PLAN_ID = "plan-fake-1";

export const FAKE_HEALTH = {
  status: "ok",
  pi_version: "1.8.0",
  build_identity: "sha256:feedfacecafebeef0000000000000000000000000000000000000000000000",
};

export const FAKE_RUNS = [
  { id: FAKE_RUN_ID, project_id: "demo", state: "running", revision: 2,
    metadata: { kind: "workflow", ticket_id: "ticket-1", plan_id: FAKE_PLAN_ID },
    created_at: "2026-12-06T10:00:00.000Z", updated_at: "2026-12-06T10:01:00.000Z" },
  { id: "baseline-fake-1", project_id: "demo", state: "completed", revision: 3,
    metadata: { kind: "baseline", project_id: "demo", repository_id: "demo" },
    created_at: "2026-12-06T09:00:00.000Z", updated_at: "2026-12-06T09:05:00.000Z" },
];

function ev(seq: number, type: string, payload: unknown) {
  return { schema_version: "0.1", event_id: `${FAKE_RUN_ID}:${seq}`, sequence: seq,
    timestamp: `2026-12-06T10:00:0${seq}.000Z`, project_id: "demo", run_id: FAKE_RUN_ID, type, payload };
}

export const FAKE_EVENTS = [
  ev(1, "run.created", { state: "queued" }),
  ev(2, "run.running", { state: "running" }),
  ev(3, "implementation.started", { task: "writer" }),
  ev(4, "validation.passed", { checks: ["npm-test"] }),
  ev(5, "run.completed", { state: "completed", reason: "every required check passed" }),
];

export const FAKE_FAILED_RUN_ID = "run-fake-failed";

/** A run whose required check fails; its log is FAKE_ARTIFACTS["check-npm-test.log"]. */
export const FAKE_FAILED_EVENTS = [
  { ...ev(1, "run.created", { state: "queued" }), run_id: FAKE_FAILED_RUN_ID },
  { ...ev(2, "validation.failed", { check: "npm-test", artifact: "check-npm-test.log" }), run_id: FAKE_FAILED_RUN_ID },
  { ...ev(3, "run.failed", { state: "failed", reason: "required check npm-test failed" }), run_id: FAKE_FAILED_RUN_ID },
];

export const FAKE_ARTIFACTS: Record<string, string> = {
  "check-npm-test.log": "> npm test\n...\nFAIL test/x.test.ts\nexpected 1 got 2\n",
};

export const FAKE_PLAN = {
  id: FAKE_PLAN_ID, revision: 1, ticket_id: "ticket-1", hash: "sha256:plan0000",
  budgets: { time_seconds: 1800, cost_usd: 5 }, base_commit: "abc123",
};

export const FAKE_BASELINES = [
  { id: "baseline-fake-1", status: "passed", commit: "abc123", recorded_at: "2026-12-06T09:05:00.000Z" },
];

export type FakeState = {
  health?: unknown;
  down?: boolean;
  runs?: unknown[];
  events?: Record<string, unknown[]>;
  plan?: unknown;
  /** "error": approve-policy exits 1 with no decision (a transport error). "none": the project has no policy (real text). */
  policy?: "approved" | "refused" | "error" | "none";
  baselines?: unknown[];
  /** Replaces the default `publication` answer. */
  publication?: unknown;
  /** `run artifact <run> <name>` prints artifacts[name] as plain text. */
  artifacts?: Record<string, string>;
  /** Projects `tickets create` accepts (default demo, luuna, pi-luuna-extension). */
  projects?: string[];
  /** Runtime tickets (`tickets create` appends, `tickets list` reads). */
  tickets?: unknown[];
  /** Local-store issues (`tickets new-issue` appends, `tickets search` reads). */
  localTickets?: unknown[];
};

export type FakeRuntimeLu = {
  dir: string;
  bin: string;
  calls(): string[][];
  /** Per call: the argv and LUUNA_NO_AUTO_START as the fake saw it (null when unset). */
  envs(): { args: string[]; noAutoStart: string | null }[];
  set(patch: FakeState): void;
};

const SCRIPT = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = __dirname;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify(args) + "\n");
fs.appendFileSync(path.join(dir, "env.jsonl"), JSON.stringify({ args, noAutoStart: process.env.LUUNA_NO_AUTO_START ?? null }) + "\n");
const s = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
const json = args.includes("--json");
const VALUED = ["--after", "--approved-by", "--acknowledge-hash", "--timeout", "--project"];
const words = args.filter((a, i) => !a.startsWith("-") && !VALUED.includes(args[i - 1]));
const flag = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const out = (v, text) => { process.stdout.write(json ? JSON.stringify(v) + "\n" : (text ?? JSON.stringify(v)) + "\n"); };
const fail = (msg, code = 1) => { process.stderr.write(msg + "\n"); process.exit(code); };
const [a, b, c] = words;
if (a === "health") { if (s.down) fail("runtime is not running"); out(s.health, "ok"); }
else if (a === "run" && b === "list") out(s.runs);
else if (a === "run" && b === "show") { const r = s.runs.find((x) => x.id === c); r ? out(r) : fail("run not found: " + c); }
else if (a === "run" && b === "follow") {
  const i = args.indexOf("--after"); const after = i >= 0 ? Number(args[i + 1]) : 0;
  const evs = (s.events[c] || []).filter((e) => e.sequence > after);
  if (!s.events[c]) fail("run not found: " + c);
  for (const e of evs) process.stdout.write(JSON.stringify(e) + "\n");
  const last = evs.length ? evs[evs.length - 1].sequence : after;
  const run = s.runs.find((x) => x.id === c);
  process.stdout.write(JSON.stringify({ run_id: c, state: run ? run.state : "completed", last_sequence: last, events_followed: evs.length }) + "\n");
}
else if (a === "plan" && b === "approve") {
  const hash = flag("--acknowledge-hash");
  if (hash !== s.plan.hash) fail("hash mismatch: plan " + c + " is " + s.plan.hash + ", acknowledged " + hash);
  out({ plan_id: c, state: "approved", approved_by: flag("--approved-by"), hash });
}
else if (a === "publication") out(s.publication ?? { run_id: b, state: "published", pr_url: "https://github.com/o/r/pull/7" });
else if (a === "run" && b === "artifact") {
  const name = words[3]; const text = (s.artifacts || {})[name];
  if (text === undefined) fail("artifact not found: " + name);
  process.stdout.write(text);
}
else if (a === "plan" && b === "show") out({ ...s.plan, id: c || s.plan.id });
else if (a === "scout") out({ ticket_id: b, scouting_id: "scouting-fake-1", state: "running" });
else if (a === "approve-policy") {
  if (s.policy === "error") fail("error: connection refused (runtime socket)");
  if (s.policy === "none") fail("Approval by policy refused: the plan's project has no approval policy; a person approves it Approve the current plan revision first; approval binds to its exact hash.");
  if (s.policy === "refused") {
    out({ plan_id: b, approved: false, rules: [
      { rule: "require_passing_baseline", passed: false, reason: "no passing baseline at the plan's base" },
      { rule: "max_cost_usd", passed: true } ] });
    process.exit(1);
  }
  out({ plan_id: b, approved: true, approved_by: "policy:sha256:policy00", rules: [
    { rule: "require_passing_baseline", passed: true }, { rule: "max_cost_usd", passed: true } ] });
}
else if (a === "baselines") out(s.baselines);
else if (a === "tickets" && b === "create") {
  if (!(s.projects || []).includes(c)) fail("project not found: " + c);
  s.tickets = s.tickets || [];
  const t = { id: "ticket-fake-" + (s.tickets.length + 1), project_id: c, title: flag("--title"), intent: flag("--intent"),
    labels: (flag("--label") || "").split(",").filter(Boolean), status: "open" };
  s.tickets.push(t); fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(s)); out(t);
}
else if (a === "tickets" && b === "list") out((s.tickets || []).filter((t) => !c || t.project_id === c));
else if (a === "tickets" && b === "search") { const q = c || ""; out((s.localTickets || []).filter((t) => (t.description || "").includes(q))); }
else if (a === "tickets" && b === "new-issue") {
  s.localTickets = s.localTickets || [];
  const t = { id: "local-fake-" + (s.localTickets.length + 1), title: flag("--title"), description: flag("--description"),
    labels: (flag("--labels") || "").split(",").filter(Boolean), status: "open" };
  s.localTickets.push(t); fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify(s)); out(t);
}
else fail("fake lu: unsupported " + args.join(" "), 2);
`;

/** Write a fake lu into a fresh temp dir and return its paths and helpers. */
export function fakeRuntimeLu(state: FakeState = {}): FakeRuntimeLu {
  const dir = mkdtempSync(join(tmpdir(), "fake-runtime-lu-"));
  const bin = join(dir, "lu");
  // .cjs sibling would change the name; keep `lu` and force CommonJS via a package.json.
  writeFileSync(join(dir, "package.json"), JSON.stringify({ type: "commonjs" }));
  writeFileSync(bin, SCRIPT);
  chmodSync(bin, 0o755);
  writeFileSync(join(dir, "calls.jsonl"), "");
  writeFileSync(join(dir, "env.jsonl"), "");
  let full: FakeState = {
    health: FAKE_HEALTH, down: false, runs: FAKE_RUNS, events: { [FAKE_RUN_ID]: FAKE_EVENTS, [FAKE_FAILED_RUN_ID]: FAKE_FAILED_EVENTS },
    publication: undefined, artifacts: FAKE_ARTIFACTS,
    plan: FAKE_PLAN, policy: "approved", baselines: FAKE_BASELINES,
    projects: ["demo", "luuna", "pi-luuna-extension"], tickets: [], localTickets: [], ...state,
  };
  const save = () => writeFileSync(join(dir, "state.json"), JSON.stringify(full));
  save();
  return {
    dir,
    bin,
    calls: () => readFileSync(join(dir, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    envs: () => readFileSync(join(dir, "env.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)),
    set(patch) {
      // The script writes tickets into state.json; keep them.
      full = { ...JSON.parse(readFileSync(join(dir, "state.json"), "utf8")), ...patch };
      save();
    },
  };
}
