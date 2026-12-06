/**
 * The coach (docs/self-evolving.md section 2): a second, cheap, tool-less model call that reads a
 * compact digest of the finished session and reports
 *   owner  the owner's own areas of improvement (private: <agent-dir>/luuna/coach/<date>.md only),
 *   gaps   development-cycle gaps (sent to deps.fileGap, which files them as tickets labelled coach),
 *   wins   what went well.
 *
 * The model call goes through ctx.modelRegistry.complete with the session's own model and provider,
 * so data leaves the machine only through the provider Pi already uses. No tools are offered.
 * The system prompt is prompts/coach/luuna-coach.md (kept out of prompts/*.md so Pi does not load it
 * as a /luuna-coach prompt template); save it into Beacon with `lu prompts create luuna-coach`.
 *
 * Settings: `coach.enabled` (boolean) in <agent-dir>/luuna.json, default true. A trusted project's
 * .pi/luuna.json may only set it to false.
 *
 * Pacing: once per session; automatically (session_shutdown) at most once per day per project.
 * `/luuna-coach run` runs it now regardless of the daily limit. The result is announced once, as a
 * one-line card at the next session_start; `/luuna-coach` expands the latest result.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cardText, clip, money, duration, section, type Card } from "./render.ts";

export type GapOwner = "luuna" | "pi-luuna-extension" | "project";
export interface OwnerItem { observation: string; suggestion: string }
export interface CoachGap { gap: string; owner: GapOwner; suggestion: string; evidence: string }
export interface CoachReport { owner: OwnerItem[]; gaps: CoachGap[]; wins: string[] }
/** What fileGap receives: the gap plus routing metadata. */
export interface FiledGap extends CoachGap { label: "coach"; project: string }

export interface CoachSettings { enabled: boolean }

/** A tool-less model call: system prompt + one user message, returns the reply text. */
export type CoachModelCall = (system: string, user: string, signal: AbortSignal) => Promise<string>;

export interface CoachDeps {
  /** Where the start card goes: autonomy's notify (quiet hours queue it for /luuna-today); default ctx.ui.notify. */
  notify?: (ctx: ExtensionContext, text: string, level: "info" | "warning" | "error") => void;
  /** Override for coach settings; default reads coach.enabled from the settings files. */
  settings?: (ctx: ExtensionContext) => CoachSettings;
  /** Pi's agent directory (getAgentDir()). */
  agentDir: string;
  /** Files one gap as a ticket (sentinel.file). Label `coach`. */
  fileGap: (gap: FiledGap) => Promise<void>;
  /** Test seam: replaces the default ctx.modelRegistry.complete call. */
  complete?: CoachModelCall;
  /** Test seam: the clock. */
  now?: () => Date;
}

const BUDGET_MS = 60_000;
const OUTPUT_CLIP = 200;
const MESSAGE_CLIP = 600;
const DIGEST_MAX = 16_000;
const WAIT_MS = 120_000;

// ---------------------------------------------------------------------------- redaction

const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(sk|rk|pk)-[A-Za-z0-9_-]{16,}/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /([a-z]+:\/\/[^\s:/@]+:)[^\s@/]+@/gi,
];
const KEY_VALUE = /\b([A-Za-z0-9_.-]*(?:api[_-]?key|token|secret|password|passwd|credential|auth)[A-Za-z0-9_.-]*)(\s*[:=]\s*|"\s*:\s*")("?)([^\s"',;&]{4,})/gi;

/** Removes credentials from text. Never throws. */
export function redact(text: string): string {
  let out = text.replace(KEY_VALUE, (_m, k, sep, q) => `${k}${sep}${q}[REDACTED]`);
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (m, g1) => (typeof g1 === "string" && /:\/\//.test(g1) ? `${g1}[REDACTED]@` : "[REDACTED]"));
  }
  return out;
}

// ---------------------------------------------------------------------------- digest

type Json = Record<string, unknown>;
const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((c) => (c && typeof c === "object" && (c as Json).type === "text" ? String((c as Json).text ?? "") : "")).join("")
      : "";
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const words = (s: string) => new Set(oneLine(s).toLowerCase().split(/\W+/).filter((w) => w.length > 2));
function similar(a: string, b: string): boolean {
  const A = words(a), B = words(b);
  if (A.size < 3 || B.size < 3) return oneLine(a).toLowerCase() === oneLine(b).toLowerCase() && A.size > 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return both / (A.size + B.size - both) >= 0.7;
}
const REFUSAL = /\b(refus\w*|denied|blocked|not allowed|forbidden|permission)\b/i;

export interface Digest { text: string; userMessages: number; toolCalls: number; errors: number; costUsd: number }

/**
 * A compact, redacted digest of a session branch (sessionManager.getBranch()).
 * Tool outputs are clipped to 200 characters; owner messages to 600.
 */
export function buildDigest(entries: readonly unknown[]): Digest {
  const lines: string[] = [];
  const calls = new Map<string, { name: string; args: string; at: number }>();
  const asked: string[] = [];
  let lastAssistantAt = 0, turnStart = 0, cost = 0, toolCalls = 0, errors = 0, users = 0, first = 0, last = 0;
  for (const raw of entries) {
    const e = raw as Json;
    if (!e || e.type !== "message" || !e.message || typeof e.message !== "object") continue;
    const m = e.message as Json;
    const at = typeof m.timestamp === "number" ? m.timestamp : Date.parse(String(e.timestamp ?? "")) || 0;
    if (at) { first ||= at; last = at; }
    if (m.role === "user") {
      users++;
      const text = oneLine(textOf(m.content));
      if (turnStart && lastAssistantAt - turnStart >= WAIT_MS) lines.push(`  (owner waited ${duration(lastAssistantAt - turnStart)} for that turn)`);
      const think = lastAssistantAt && at ? at - lastAssistantAt : 0;
      const repeat = asked.findIndex((p) => similar(p, text));
      lines.push(`OWNER${think >= WAIT_MS ? ` (after ${duration(think)})` : ""}${repeat >= 0 ? ` [REPEATS owner message #${repeat + 1}]` : ""}: ${clip(text, MESSAGE_CLIP)}`);
      asked.push(text);
      turnStart = at;
    } else if (m.role === "assistant") {
      lastAssistantAt = at || lastAssistantAt;
      const usage = m.usage as Json | undefined;
      const c = usage && typeof usage.cost === "object" ? Number((usage.cost as Json).total) : NaN;
      if (Number.isFinite(c)) cost += c;
      if (m.stopReason === "error" || m.stopReason === "aborted") {
        errors++;
        lines.push(`  AGENT ${m.stopReason}: ${clip(oneLine(String(m.errorMessage ?? "")), OUTPUT_CLIP)}`);
      }
      for (const part of Array.isArray(m.content) ? (m.content as Json[]) : []) {
        if (part?.type !== "toolCall") continue;
        toolCalls++;
        calls.set(String(part.id), { name: String(part.name), args: clip(oneLine(JSON.stringify(part.arguments ?? {})), 160), at });
      }
    } else if (m.role === "toolResult") {
      lastAssistantAt = at || lastAssistantAt;
      const call = calls.get(String(m.toolCallId));
      const out = oneLine(textOf(m.content));
      const failed = m.isError === true;
      const refused = REFUSAL.test(out);
      if (failed) errors++;
      const took = call?.at && at ? ` ${duration(at - call.at)}` : "";
      const status = failed ? (refused ? "REFUSED" : "ERROR") : refused ? "ok(refusal?)" : "ok";
      lines.push(`  tool ${call?.name ?? String(m.toolName ?? "?")} ${call?.args ?? ""} -> ${status}${took}${failed || refused ? `: ${clip(out, OUTPUT_CLIP)}` : out ? ` | ${clip(out, OUTPUT_CLIP)}` : ""}`);
    }
  }
  if (turnStart && lastAssistantAt - turnStart >= WAIT_MS) lines.push(`  (owner waited ${duration(lastAssistantAt - turnStart)} for that turn)`);
  const head = `Session: ${users} owner messages, ${toolCalls} tool calls, ${errors} errors, ${first && last ? duration(last - first) : "unknown"} long${cost ? `, cost ${money(cost)}` : ""}.`;
  let body = lines.join("\n");
  if (body.length > DIGEST_MAX) body = `${body.slice(0, DIGEST_MAX / 4)}\n  ... (middle of session omitted) ...\n${body.slice(-(DIGEST_MAX * 3) / 4)}`;
  return { text: redact(`${head}\n${body}`), userMessages: users, toolCalls, errors, costUsd: cost };
}

// ---------------------------------------------------------------------------- strict JSON

const OWNERS: readonly GapOwner[] = ["luuna", "pi-luuna-extension", "project"];
const isStr = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
function exactKeys(o: unknown, keys: string[], where: string): asserts o is Json {
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error(`${where} must be an object`);
  const got = Object.keys(o).sort().join(",");
  if (got !== [...keys].sort().join(",")) throw new Error(`${where} must have exactly the keys ${keys.join(", ")} (got ${got || "none"})`);
}

/** Parses and validates the coach's reply. Throws with the reason when it is not exactly the contract. */
export function parseCoachReply(reply: string): CoachReport {
  const trimmed = reply.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, "$1");
  let data: unknown;
  try { data = JSON.parse(trimmed); } catch { throw new Error("reply is not valid JSON"); }
  exactKeys(data, ["owner", "gaps", "wins"], "reply");
  const { owner, gaps, wins } = data;
  if (!Array.isArray(owner) || !Array.isArray(gaps) || !Array.isArray(wins)) throw new Error("owner, gaps and wins must be arrays");
  owner.forEach((o, i) => {
    exactKeys(o, ["observation", "suggestion"], `owner[${i}]`);
    if (!isStr(o.observation) || !isStr(o.suggestion)) throw new Error(`owner[${i}] fields must be non-empty strings`);
  });
  gaps.forEach((g, i) => {
    exactKeys(g, ["gap", "owner", "suggestion", "evidence"], `gaps[${i}]`);
    if (![g.gap, g.suggestion, g.evidence].every(isStr)) throw new Error(`gaps[${i}] fields must be non-empty strings`);
    if (!OWNERS.includes(g.owner as GapOwner)) throw new Error(`gaps[${i}].owner must be one of ${OWNERS.join(", ")}`);
  });
  wins.forEach((w, i) => { if (!isStr(w)) throw new Error(`wins[${i}] must be a non-empty string`); });
  return { owner: owner as OwnerItem[], gaps: gaps as CoachGap[], wins: wins as string[] };
}

/** Asks the model; on invalid output retries once, telling it what was wrong. */
export async function askCoach(call: CoachModelCall, system: string, digest: string, signal: AbortSignal): Promise<CoachReport> {
  const first = await call(system, digest, signal);
  try {
    return parseCoachReply(first);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    const retry = `${digest}\n\nYour previous reply was rejected: ${why}. Reply again with only the JSON object in the required shape.`;
    return parseCoachReply(await call(system, retry, signal));
  }
}

// ---------------------------------------------------------------------------- prompt, settings, state

const FALLBACK_PROMPT =
  'You are the Luuna coach. Review the session digest. Reply with JSON only: {"owner":[{"observation":"","suggestion":""}],"gaps":[{"gap":"","owner":"luuna"|"pi-luuna-extension"|"project","suggestion":"","evidence":""}],"wins":[""]}';
export function coachPrompt(): string {
  try { return readFileSync(new URL("../prompts/coach/luuna-coach.md", import.meta.url), "utf8"); } catch { return FALLBACK_PROMPT; }
}

function readCoachEnabled(file: string): boolean | undefined {
  try {
    const v = (JSON.parse(readFileSync(file, "utf8")) as Json)?.coach as Json | undefined;
    return typeof v?.enabled === "boolean" ? v.enabled : undefined;
  } catch { return undefined; }
}
/** coach.enabled: global file decides (default true); a trusted project file may only turn it off. */
export function coachSettings(agentDir: string, ctx: Pick<ExtensionContext, "cwd" | "isProjectTrusted">): CoachSettings {
  let enabled = readCoachEnabled(join(agentDir, "luuna.json")) ?? true;
  let trusted = false;
  try { trusted = ctx.isProjectTrusted(); } catch { /* treat as untrusted */ }
  if (enabled && trusted && readCoachEnabled(join(ctx.cwd, CONFIG_DIR_NAME, "luuna.json")) === false) enabled = false;
  return { enabled };
}

export interface CoachLatest extends CoachReport { at: string; project: string; filed: number; failedToFile: number }
export interface CoachState { lastRun: Record<string, string>; latest?: CoachLatest; unseen?: boolean }

export const coachDir = (agentDir: string) => join(agentDir, "luuna", "coach");
const statePath = (agentDir: string) => join(coachDir(agentDir), "state.json");
export function readState(agentDir: string): CoachState {
  try {
    const s = JSON.parse(readFileSync(statePath(agentDir), "utf8")) as CoachState;
    return { lastRun: s.lastRun && typeof s.lastRun === "object" ? s.lastRun : {}, latest: s.latest, unseen: s.unseen === true };
  } catch { return { lastRun: {} }; }
}
function writeState(agentDir: string, state: CoachState) {
  mkdirSync(coachDir(agentDir), { recursive: true, mode: 0o700 });
  writeFileSync(statePath(agentDir), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}
export const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Whether an automatic run may happen: not yet this session, and not yet today for this project. */
export function mayRunAutomatically(state: CoachState, project: string, now: Date, ranThisSession: boolean): boolean {
  return !ranThisSession && state.lastRun[project] !== day(now);
}

/** Appends the private report to <agent-dir>/luuna/coach/<date>.md and returns the path. */
export function writePrivate(agentDir: string, now: Date, project: string, session: string, r: CoachReport): string {
  const file = join(coachDir(agentDir), `${day(now)}.md`);
  mkdirSync(coachDir(agentDir), { recursive: true, mode: 0o700 });
  const out = [`## ${now.toISOString()} · ${project}${session ? ` · session ${session}` : ""}`, ""];
  out.push("### For you", ...(r.owner.length ? r.owner.map((o) => `- ${o.observation}\n  - Try: ${o.suggestion}`) : ["- nothing this time"]), "");
  out.push("### Wins", ...(r.wins.length ? r.wins.map((w) => `- ${w}`) : ["- none recorded"]), "");
  out.push("### Gaps (filed as tickets, label coach)", ...(r.gaps.length ? r.gaps.map((g) => `- [${g.owner}] ${g.gap}\n  - Fix: ${g.suggestion}\n  - Evidence: ${g.evidence}`) : ["- none"]), "", "");
  appendFileSync(file, out.join("\n"), { mode: 0o600 });
  return file;
}

// ---------------------------------------------------------------------------- run + render

function defaultCall(ctx: ExtensionContext): CoachModelCall {
  return async (system, user, signal) => {
    const model = ctx.model;
    if (!model) throw new Error("no model is selected");
    const reply = await ctx.modelRegistry.complete(model, { systemPrompt: system, messages: [{ role: "user", content: user, timestamp: Date.now() }] }, { signal } as never);
    if (reply.stopReason === "error" || reply.stopReason === "aborted") throw new Error(reply.errorMessage || `model call ${reply.stopReason}`);
    return reply.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  };
}

/** One coach run: digest, model call, private file, gap filing, state. Throws on failure. */
export async function runCoach(deps: CoachDeps, ctx: ExtensionContext, signal: AbortSignal): Promise<CoachLatest | undefined> {
  const now = (deps.now ?? (() => new Date()))();
  const digest = buildDigest(ctx.sessionManager.getBranch());
  if (digest.userMessages === 0) return undefined;
  const report = await askCoach(deps.complete ?? defaultCall(ctx), coachPrompt(), digest.text, signal);
  let session = "";
  try { session = ctx.sessionManager.getSessionId(); } catch { /* none */ }
  writePrivate(deps.agentDir, now, ctx.cwd, session, report);
  let filed = 0, failedToFile = 0;
  for (const g of report.gaps) {
    try { await deps.fileGap({ ...g, label: "coach", project: ctx.cwd }); filed++; } catch { failedToFile++; }
  }
  const latest: CoachLatest = { ...report, at: now.toISOString(), project: ctx.cwd, filed, failedToFile };
  const state = readState(deps.agentDir);
  state.lastRun[ctx.cwd] = day(now);
  writeState(deps.agentDir, { ...state, latest, unseen: true });
  return latest;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export function summaryLine(l: CoachLatest): string {
  return `coach: ${plural(l.owner.length, "suggestion")} for you, ${plural(l.filed, "gap")} filed${l.wins.length ? `, ${plural(l.wins.length, "win")}` : ""} · /luuna-coach`;
}
export function coachCard(l: CoachLatest): Card {
  const body: string[] = [section("for you")];
  body.push(...(l.owner.length ? l.owner.flatMap((o) => [`• ${o.observation}`, `  try: ${o.suggestion}`]) : ["nothing this time"]));
  if (l.wins.length) body.push(section("wins"), ...l.wins.map((w) => `✓ ${w}`));
  if (l.gaps.length) body.push(section("gaps filed (label coach)"), ...l.gaps.map((g) => `• [${g.owner}] ${g.gap}`));
  return { head: `coach · ${l.at.slice(0, 10)} · ${clip(l.project, 60)}`, body, foot: `${plural(l.filed, "gap")} filed${l.failedToFile ? `, ${l.failedToFile} failed` : ""} · /luuna-coach run` };
}

export function registerCoach(pi: ExtensionAPI, deps: CoachDeps): void {
  let ranThisSession = false;
  const settings = (ctx: ExtensionContext) => (deps.settings ? deps.settings(ctx) : coachSettings(deps.agentDir, ctx));
  const run = async (ctx: ExtensionContext) => {
    ranThisSession = true;
    return runCoach(deps, ctx, AbortSignal.timeout(BUDGET_MS));
  };

  pi.on("session_start", async (_event, ctx) => {
    ranThisSession = false;
    try {
      if (!settings(ctx).enabled) return;
      const state = readState(deps.agentDir);
      if (!state.unseen || !state.latest) return;
      writeState(deps.agentDir, { ...state, unseen: false });
      (deps.notify ? deps.notify(ctx, summaryLine(state.latest), "info") : ctx.ui.notify(summaryLine(state.latest), "info"));
    } catch { /* never block startup */ }
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    try {
      if (!settings(ctx).enabled) return;
      if (!mayRunAutomatically(readState(deps.agentDir), ctx.cwd, (deps.now ?? (() => new Date()))(), ranThisSession)) return;
      await run(ctx);
    } catch { /* best effort */ }
  });

  pi.registerCommand("luuna-coach", {
    description: "Show the coach's latest review of how you work; `/luuna-coach run` reviews this session now",
    handler: async (args, ctx) => {
      if (!settings(ctx).enabled) return ctx.ui.notify('The coach is off. Set {"coach":{"enabled":true}} in the global luuna.json to turn it on.', "info");
      const state = readState(deps.agentDir);
      if (args.trim() === "run" || !state.latest) {
        if (ranThisSession) return ctx.ui.notify("The coach already reviewed this session.", "info");
        ctx.ui.notify("coach: reviewing this session...", "info");
        try {
          const latest = await run(ctx as ExtensionContext);
          if (!latest) return ctx.ui.notify("coach: nothing to review yet in this session.", "info");
          writeState(deps.agentDir, { ...readState(deps.agentDir), unseen: false });
          return ctx.ui.notify(cardText(coachCard(latest)).join("\n"), "info");
        } catch (error) {
          return ctx.ui.notify(`coach failed: ${error instanceof Error ? error.message : String(error)}`, "warning");
        }
      }
      writeState(deps.agentDir, { ...state, unseen: false });
      ctx.ui.notify(cardText(coachCard(state.latest)).join("\n"), "info");
    },
  });
}
