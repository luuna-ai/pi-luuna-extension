/**
 * End to end inside real Pi: an SDK session with a scripted (faux) model loads the extension
 * from its package path, and the model calls the lu tools, bash and edit like a real agent would.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager } from "@earendil-works/pi-coding-agent";
import { createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { LU, scratchRepo } from "./helpers.ts";

const EXTENSION = fileURLToPath(new URL("../extensions/luuna/index.ts", import.meta.url));

test("a Pi session uses lu through the extension, with no runtime", { skip: !LU && "lu not found" }, async () => {
  const { repo, home } = scratchRepo();
  const oldHome = process.env.HOME;
  const oldBin = process.env.LU_BIN;
  process.env.LU_BIN = LU;
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = `${home}/.pi-agent`;
  // "with no runtime": pin local mode, so a runtime running on this machine is not used.
  mkdirSync(`${home}/.pi-agent`, { recursive: true });
  writeFileSync(`${home}/.pi-agent/luuna.json`, JSON.stringify({ mode: "local" }));
  const faux = createFauxCore({ provider: "luuna-faux" });
  try {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall("lu_tickets", { verb: "init" })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("lu_tickets", { verb: "new-issue", args: ["--title", "From Pi"] })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("bash", { command: "lu plan list" })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("write", { path: ".luuna/missions/issues.jsonl", content: "{}" })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxToolCall("lu_tickets", { verb: "show-issue", args: ["missing-id"] })], { stopReason: "toolUse" }),
      fauxAssistantMessage([fauxText("done")]),
      fauxAssistantMessage([fauxText("ok")]),
    ]);
    const resourceLoader = new DefaultResourceLoader({
      cwd: repo,
      agentDir: `${home}/.pi-agent`,
      additionalExtensionPaths: [EXTENSION],
    });
    await resourceLoader.reload();
    const modelRuntime = await ModelRuntime.create({ authPath: `${home}/auth.json`, modelsPath: null, refreshOnCreate: false });
    const m = faux.getModel()!;
    modelRuntime.registerProvider(faux.provider, {
      api: faux.api as any,
      apiKey: "test",
      baseUrl: m.baseUrl,
      streamSimple: faux.streamSimple as any,
      models: [{ id: m.id, name: m.name, reasoning: false, input: ["text"], cost: m.cost, contextWindow: m.contextWindow, maxTokens: m.maxTokens } as any],
    });
    const { session } = await createAgentSession({
      modelRuntime,
      cwd: repo,
      resourceLoader,
      sessionManager: SessionManager.inMemory(),
      model: m,
    });
    try {
      await session.bindExtensions?.({});
      await session.prompt("Set up tickets and add one");
      const results = session.messages.filter((m: any) => m.role === "toolResult") as any[];
      const text = (m: any) => m.content.map((c: any) => c.text ?? "").join("");
      assert.equal(results.length, 5, JSON.stringify(results.map((r) => [r.toolName, text(r)])));
      assert.ok(!results[0].isError, text(results[0]));
      assert.match(text(results[1]), /"success": true/);
      assert.ok(results[2].isError, "lu plan list must be blocked");
      assert.match(text(results[2]), /needs the Luuna runtime/);
      assert.ok(results[3].isError, "direct store write must be blocked");
      assert.match(text(results[3]), /do not edit \.luuna\/missions/);
      assert.ok(results[4].isError, "native CLI errors must reach the model");
      // The stores were created during the first run, so the context arrives with the next one.
      await session.prompt("What is ready?");
      // Pi sends changed sections as a system patch message; find ours.
      const patch = session.messages.find((m: any) => m.role === "system" && m.sections?.luuna) as any;
      assert.ok(patch, "the luuna context section was sent to the model");
      assert.match(patch.sections.luuna, /Missions Quick Reference[\s\S]*From Pi/);
    } finally {
      session.dispose();
    }
  } finally {
    if (oldBin === undefined) delete process.env.LU_BIN;
    else process.env.LU_BIN = oldBin;
    process.env.HOME = oldHome;
    delete process.env.PI_CODING_AGENT_DIR;
  }
});
