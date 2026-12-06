/** /luuna-ship: refusals, preflight warnings and the instructions sent to the agent. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeRuntimeTicket, registerShipCommand, shipInstructions } from "../src/runtime-workflow.ts";

function setup(opts: { health?: any; baselines?: any[]; runs?: any[] } = {}) {
  const client: any = {
    bin: "/fake/lu",
    problem: undefined,
    health: async () => opts.health ?? { status: "ok", build_identity: "deadbeefcafe" },
    run: async (args: string[]) => {
      if (args[0] === "baselines") return { ok: true, code: 0, json: { baselines: opts.baselines ?? [] }, stdout: "", stderr: "" };
      if (args[0] === "run") return { ok: true, code: 0, json: opts.runs ?? [], stdout: "", stderr: "" };
      return { ok: false, code: 1, stdout: "", stderr: "" };
    },
    follow: async () => ({ ended: true, lastSeq: 0 }),
  };
  let handler: any;
  const sent: any[] = [];
  const pi: any = { registerCommand: (_n: string, o: any) => (handler = o.handler), sendUserMessage: (t: string, o: any) => sent.push({ t, o }) };
  registerShipCommand(pi, { client: () => client, project: () => "p", now: () => Date.parse("2026-12-06T00:00:00Z") });
  const notes: any[] = [];
  const ctx: any = { hasUI: true, model: { id: "m" }, isIdle: () => true, ui: { notify: (t: string, l: string) => notes.push({ t, l }) } };
  return { run: (a: string) => handler(a, ctx), ctx, sent, notes };
}

test("refuses without a model and with a bad id", async () => {
  const s = setup();
  s.ctx.model = undefined;
  await s.run("abc-1");
  assert.equal(s.sent.length, 0);
  assert.match(s.notes[0].t, /No model/);
  await s.run("-x");
  assert.match(s.notes[1].t, /Usage/);
});

test("refuses when the runtime is down", async () => {
  const s = setup({ health: { error: "connection refused" } });
  await s.run("abc-1");
  assert.equal(s.sent.length, 0);
  assert.equal(s.notes[0].l, "error");
});

test("sends adopt instructions with preflight warnings", async () => {
  const s = setup({
    baselines: [{ project: "p", state: "failed", commit: "0123456789abcdef", created_at: "2026-12-05T00:00:00Z" }],
    runs: [1, 2, 3, 4].map((i) => ({ id: `r${i}`, state: "running" })),
  });
  await s.run("abc-1");
  assert.equal(s.sent.length, 1);
  const text = s.sent[0].t as string;
  assert.match(text, /tickets adopt abc-1/);
  assert.match(text, /do NOT implement/);
  assert.match(text, /--timeout 1800/);
  assert.match(text, /file every refusal, stall or surprise with lu_runtime dogfood/);
  assert.match(text, /baseline is failed/);
  assert.match(text, /4 runs are executing; the runtime may refuse another \(limit about 4\)/);
});

test("runtime ticket ids skip adopt", () => {
  assert.ok(looksLikeRuntimeTicket("tkt_123"));
  const t = shipInstructions({ id: "tkt_1", runtimeTicket: true, scoutTimeoutSec: 900, preflight: { activeRuns: 0, warnings: [] } });
  assert.doesNotMatch(t, /tickets adopt/);
  assert.match(t, /scout tkt_1 --timeout 900/);
});

test("full autonomy: approve-policy first, delegation as the approver, never ask the person, next ticket", () => {
  const pre = { activeRuns: 0, warnings: [] };
  const t = shipInstructions({ id: "abc-1", runtimeTicket: false, scoutTimeoutSec: 900, preflight: pre, autonomy: "full", approver: "Owner" });
  assert.match(t, /approve-policy <plan> --json first/);
  assert.match(t, /narrow the plan and re-scout/);
  assert.match(t, /approves as Owner/);
  assert.match(t, /Never stop to ask the person/);
  assert.match(t, /next ready ticket/);
  assert.match(t, /lu_runtime dogfood/);
  assert.doesNotMatch(t, /ask me|needed me|tell the person/i);
  // Without an approver the delegation path says what to do instead of asking.
  assert.match(shipInstructions({ id: "abc-1", runtimeTicket: false, scoutTimeoutSec: 900, preflight: pre }), /no approver is set/);
});

test("supervised autonomy keeps the person's approval", () => {
  const t = shipInstructions({ id: "abc-1", runtimeTicket: false, scoutTimeoutSec: 900, preflight: { activeRuns: 0, warnings: [] }, autonomy: "supervised" });
  assert.match(t, /ask me \(the person\) to approve/);
  assert.doesNotMatch(t, /next ready ticket/);
});
