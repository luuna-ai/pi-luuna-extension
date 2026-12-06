/**
 * The sentinel (docs/self-evolving.md section 1): every solvable problem in a Pi session becomes a
 * routed, deduplicated, rate-limited ticket in the repository that owns it.
 *
 * Stable API:
 *
 *   const s = createSentinel({
 *     client,            // RuntimeClient (src/runtime-client.ts): files with `tickets create`, dedupes with `tickets list`
 *     cwd,               // the session's folder; the local store fallback runs here unless localCwd says otherwise
 *     project?,          // current project id for "project"/"unknown" owners; omitted -> runtime default (cwd's project)
 *     localLu?,          // local `lu` (src/lu.ts resolveLu()) for the `tickets new-issue` fallback; none -> no fallback
 *     localCwd?,         // per-owner folder for the local fallback, e.g. {"pi-luuna-extension": "<extension repo>"}
 *     ledgerPath?,       // default <agent-dir>/luuna/sentinel.jsonl (PI_CODING_AGENT_DIR or ~/.pi/agent)
 *     maxPerHour?,       // `sentinel.maxPerHour`, default 20
 *     buildHash?, extensionVersion?, now?,
 *   });
 *   s.classify(text, source)      -> "luuna" | "pi-luuna-extension" | "project" | "unknown"
 *   s.fingerprint(owner, source, text) -> 16-hex string
 *   await s.file({ title, output, run?, command?, repro?, source, ownerHint?, labels? })
 *       -> { action: "filed" | "occurrence" | "deferred" | "failed", owner, fingerprint, ticket?, project?, where?, error? }
 *   s.observe(event)              // fire-and-forget; event = a Pi tool_result or {type:"runtime", runId, kind, payload}
 *   await s.idle()                // resolves when every queued observe()/file() has finished
 *   s.ledger()                    // every ledger record, oldest first
 *
 *   registerSentinel(pi, deps) -> { sentinel, onRuntimeEvent(ev) }
 *     subscribes to Pi `tool_result` (isError results and lu_runtime refusals); call onRuntimeEvent
 *     for each runtime event the watcher sees (validation.failed, run.failed, hands_off_stopped, needs-human).
 *
 *   readSentinelLedger(day?: "YYYY-MM-DD", path = defaultLedgerPath()) -> LedgerRecord[] (that UTC day, or all)
 *
 * Filed from tool_result: isError results only, minus intended refusals (isIntended(): forbidden verbs,
 * details.refused === "autonomy", usage/alias refusals with a retry, delegated policy refusals, the
 * four-active-runs queue, user aborts/code 130). A refusal is filed only after REPEAT_N (3) repeats.
 * Ledger: JSONL, one LedgerRecord per line: {at, fingerprint, owner, source, title, action, ticket?, project?, where?, run?, labels?}.
 *
 * The body carries `fingerprint: <hex>` so open tickets can be matched later. Output is redacted
 * (tokens, LUUNA_* values, Authorization headers) and truncated to 4 KB. Never files about the owner.
 */
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { runLu } from "./lu.ts";
import type { RuntimeClient } from "./runtime-client.ts";

export type Owner = "luuna" | "pi-luuna-extension" | "project" | "unknown";

export type SentinelIssue = {
  title: string;
  output: string;
  source: string;
  run?: string;
  command?: string;
  repro?: string;
  ownerHint?: Owner;
  /** Extra labels, e.g. "coach". */
  labels?: string[];
};

export type LedgerRecord = {
  at: string;
  fingerprint: string;
  owner: Owner;
  source: string;
  title: string;
  action: "filed" | "occurrence" | "deferred" | "failed";
  ticket?: string;
  project?: string;
  where?: "runtime" | "local";
  run?: string;
  /** The labels the ticket was filed with (filed records). */
  labels?: string[];
};

export type FileResult = Pick<LedgerRecord, "action" | "owner" | "fingerprint" | "ticket" | "project" | "where" | "labels"> & { error?: string };

export type SentinelDeps = {
  client: Pick<RuntimeClient, "run">;
  cwd: string;
  project?: string;
  localLu?: string;
  localCwd?: Partial<Record<Owner, string>>;
  ledgerPath?: string;
  maxPerHour?: number;
  buildHash?: string;
  extensionVersion?: string;
  now?: () => number;
};

export const MAX_OUTPUT_BYTES = 4096;
/** Generous on purpose (owner: do not optimise for cost); fingerprint dedupe is the real noise guard. */
export const DEFAULT_MAX_PER_HOUR = 20;

export function defaultLedgerPath(env: NodeJS.ProcessEnv = process.env): string {
  const agentDir = env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  return join(agentDir, "luuna", "sentinel.jsonl");
}

/** Ordered rules: the first match wins. Project reasons before extension before runtime. */
const RULES: { owner: Owner; re: RegExp }[] = [
  { owner: "project", re: /Blocked \(missing dependency|missing manifest recipe|no recipe for|validation\.failed|required check [\w-]+ failed|\b(npm|cargo|pytest|go)[- ]test\b.*(fail|blocked)|\bFAIL\b|tsc.*error TS\d+|build failed/i },
  { owner: "pi-luuna-extension", re: /not an allowlisted runtime verb|not on the runtime allowlist|pi-luuna-extension|extension (exception|error)|\b(TypeError|ReferenceError|SyntaxError|RangeError)\b|Cannot read propert|failed to (render|parse)|src\/[\w-]+\.ts/ },
  { owner: "luuna", re: /Approval by policy refused|\bruntime\b|\blu [\w-]+( [\w-]+)? (exited|failed|refused)|hands_off_stopped|run\.failed|needs-human|LUUNA_|connection refused|build_identity|\bplan .*hash mismatch/i },
];

export function classify(text: string, source = "", hint?: Owner): Owner {
  if (hint) return hint;
  if (source === "extension") return "pi-luuna-extension";
  for (const r of RULES) if (r.re.test(text)) return r.owner;
  if (/^lu_runtime|^runtime/.test(source)) return "luuna";
  return "unknown";
}

/** Strip what changes between occurrences of the same problem. */
export function normalise(text: string): string {
  return text
    .replace(/\d{4}-\d{2}-\d{2}[T ][\d:.]+Z?/g, "<ts>")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>")
    .replace(/(?:~|\.{1,2})?(?:\/[\w.@+-]+){2,}\/?/g, "<path>")
    .replace(/\b(?:sha256:)?[0-9a-f]{7,}\b/gi, "<hex>")
    .replace(/\b([a-z][\w]*-)+[0-9a-f]{4,}\b/gi, "<id>")
    .replace(/\d+(\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function fingerprint(owner: Owner, source: string, text: string): string {
  return createHash("sha256").update(`${owner}\n${source}\n${normalise(text)}`).digest("hex").slice(0, 16);
}

export function redact(text: string): string {
  return text
    .replace(/^(\s*authorization\s*[:=]\s*).*$/gim, "$1[redacted]")
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g, "$1 [redacted]")
    .replace(/\b(LUUNA_[A-Z0-9_]+)\s*=\s*("[^"]*"|'[^']*'|\S+)/g, "$1=[redacted]")
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|API_KEY|APIKEY)[A-Z0-9_]*)\s*[=:]\s*("[^"]*"|'[^']*'|\S+)/gi, "$1=[redacted]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{16,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[redacted]");
}

export function truncate(text: string, max = MAX_OUTPUT_BYTES): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= max) return text;
  return buf.subarray(0, max).toString("utf8").replace(/�$/, "") + `\n… [truncated ${buf.length - max} bytes]`;
}

const PROJECT_OF: Record<Owner, (deps: SentinelDeps) => string | undefined> = {
  luuna: () => "luuna",
  "pi-luuna-extension": () => "pi-luuna-extension",
  project: (d) => d.project,
  unknown: (d) => d.project,
};

/**
 * Labels: dogfood plus the area. luuna -> runtime, or tui / missions when the text clearly names the
 * TUI or `lu tickets` / Missions; the extension -> pi-extension; project and unknown -> triage.
 */
export function labelsFor(owner: Owner, text: string): string[] {
  if (owner === "luuna") {
    if (/\blu tickets\b|\bmissions?\b/i.test(text)) return ["dogfood", "missions"];
    if (/\bluuna-tui\b|\bthe TUI\b|\bTUI\b/.test(text)) return ["dogfood", "tui"];
    return ["dogfood", "runtime"];
  }
  if (owner === "pi-luuna-extension") return ["dogfood", "pi-extension"];
  return ["dogfood", "triage"];
}

/** How many times the same refusal must recur (the agent retried and failed) before it is filed. */
export const REPEAT_N = 3;

const REFUSAL = /refused|not on the runtime allowlist|not an allowlisted|usage:|unknown (flag|option|verb)/i;

/**
 * Refusals that are the system working as designed, never filed: forbidden verbs, autonomy-gate
 * refusals, usage/alias refusals that carry a retry, policy refusals the delegation path handled,
 * the four-active-runs queue, and user aborts (Esc, code 130).
 */
export function isIntended(text: string, details: any = {}): boolean {
  // Structured details from lu_runtime (refused: forbidden | autonomy | usage | run-kind; retry; delegated; queued; code).
  if (["autonomy", "forbidden"].includes(details?.refused)) return true;
  if (details?.kind === "run.needs_human" || (Array.isArray(details?.labels) && details.labels.includes("needs-human"))) return true;
  if (details?.forbidden) return true;
  if (details?.retry || details?.retryWith || details?.delegated || details?.queued) return true;
  if (details?.code === 130 || details?.aborted || details?.cancelled) return true;
  return /is forbidden for the agent|\bfour active runs\b|\b4 active runs\b|wait for a run to finish|^Cancelled\b|\baborted by (the )?user\b|\bexit(ed)? (code )?130\b|retry with:|did you mean\b|delegat(ed|ing) (to|approval)/im.test(text);
}

const NOT_REGISTERED = /not registered|unknown project|project not found|no such project|no project/i;

function ticketId(j: any): string | undefined {
  const id = j?.id ?? j?.ticket_id ?? j?.ticket?.id ?? j?.issue?.id;
  return typeof id === "string" ? id : undefined;
}

function textOf(event: any): string {
  const c = event?.content;
  if (Array.isArray(c)) return c.map((p: any) => (p?.type === "text" ? p.text : "")).join("\n").trim();
  return typeof c === "string" ? c : "";
}

export function createSentinel(deps: SentinelDeps) {
  const ledgerPath = deps.ledgerPath ?? defaultLedgerPath();
  const maxPerHour = deps.maxPerHour ?? DEFAULT_MAX_PER_HOUR;
  const now = deps.now ?? Date.now;
  let queue: Promise<unknown> = Promise.resolve();
  const refusals = new Map<string, number>();

  const ledger = (): LedgerRecord[] => {
    try {
      return readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean).flatMap((l) => {
        try { return [JSON.parse(l) as LedgerRecord]; } catch { return []; }
      });
    } catch {
      return [];
    }
  };
  const append = (r: LedgerRecord) => {
    mkdirSync(dirname(ledgerPath), { recursive: true });
    appendFileSync(ledgerPath, JSON.stringify(r) + "\n", { mode: 0o600 });
  };

  const body = (i: SentinelIssue, owner: Owner, fp: string) => [
    `Symptom: ${i.title}`,
    "",
    `Source: ${i.source}`,
    `Owner: ${owner}`,
    `Run: ${i.run ?? "none"}`,
    `Command: ${i.command ? redact(i.command) : "none"}`,
    `Build hash: ${deps.buildHash ?? "unknown"}`,
    `Extension version: pi-luuna-extension ${deps.extensionVersion ?? "unknown"}`,
    `Repro: ${i.repro ?? (i.command ? `run \`${redact(i.command)}\`${i.run ? ` against run ${i.run}` : ""}` : "see output")}`,
    "",
    "Output:",
    "```",
    truncate(redact(i.output)),
    "```",
    "",
    `fingerprint: ${fp}`,
  ].join("\n");

  /** An open ticket in the owner's project whose body carries this fingerprint. */
  const findOpen = async (project: string | undefined, fp: string): Promise<string | undefined> => {
    const r = await deps.client.run(["tickets", "list", ...(project ? [project] : []), "--json"], { timeoutMs: 30_000 }).catch(() => undefined);
    if (!r?.ok) return undefined;
    const j = r.json as any;
    const list: any[] = Array.isArray(j) ? j : Array.isArray(j?.tickets) ? j.tickets : [];
    const hit = list.find((t) => !/^(closed|done|cancel)/i.test(String(t?.status ?? t?.state ?? "open"))
      && JSON.stringify(t).includes(`fingerprint: ${fp}`));
    return hit ? ticketId(hit) ?? "?" : undefined;
  };

  const fileLocal = async (owner: Owner, i: SentinelIssue, text: string, labels: string[], fp: string) => {
    if (!deps.localLu) return { error: "no local lu for the fallback" };
    const cwd = deps.localCwd?.[owner] ?? deps.cwd;
    const s = await runLu(deps.localLu, ["tickets", "search", `fingerprint: ${fp}`, "--json"], { cwd, timeoutMs: 30_000 }).catch(() => undefined);
    if (s && s.code === 0 && s.stdout.includes(fp)) {
      let id: string | undefined;
      try { const j = JSON.parse(s.stdout); id = ticketId(Array.isArray(j) ? j[0] : j?.issues?.[0] ?? j); } catch { /* text */ }
      return { existing: id ?? "?" };
    }
    const r = await runLu(deps.localLu, ["tickets", "new-issue", "--title", i.title, "--type", "bug",
      "--labels", labels.join(","), "--description", text, "--json"], { cwd, timeoutMs: 30_000 });
    if (r.code !== 0) return { error: (r.stderr || r.stdout).trim() || `lu tickets new-issue exited ${r.code}` };
    let id: string | undefined;
    try { id = ticketId(JSON.parse(r.stdout)); } catch { id = r.stdout.match(/\b[\w-]+-[0-9a-f]{4,}\b/)?.[0]; }
    return { ticket: id ?? "?" };
  };

  const doFile = async (i: SentinelIssue): Promise<FileResult> => {
    const raw = `${i.title}\n${i.output}`;
    const owner = classify(raw, i.source, i.ownerHint);
    const fp = fingerprint(owner, i.source, i.title || i.output);
    const project = PROJECT_OF[owner](deps);
    const rec = (r: Omit<LedgerRecord, "at" | "fingerprint" | "owner" | "source" | "title" | "run">): FileResult => {
      append({ at: new Date(now()).toISOString(), fingerprint: fp, owner, source: i.source, title: i.title, run: i.run, ...r });
      return { owner, fingerprint: fp, ...r };
    };
    const past = ledger();
    const known = past.find((r) => r.fingerprint === fp && r.action === "filed");
    // A repeat only records an occurrence in the ledger: `lu` has no ticket comment verb yet
    // (luuna ticket-ad8d7ce4). TODO: comment "seen again <at>, run <run>" on the ticket once it lands.
    if (known) return rec({ action: "occurrence", ticket: known.ticket, project: known.project, where: known.where });
    const open = await findOpen(project, fp);
    if (open) return rec({ action: "occurrence", ticket: open, project, where: "runtime" });
    const hourAgo = now() - 3_600_000;
    if (past.filter((r) => r.action === "filed" && Date.parse(r.at) > hourAgo).length >= maxPerHour) {
      return rec({ action: "deferred", project });
    }
    const labels = [...labelsFor(owner, raw), ...(i.labels ?? [])].filter((l, n, a) => a.indexOf(l) === n);
    const text = body(i, owner, fp);
    const args = ["tickets", "create", ...(project ? [project] : []), "--title", i.title, "--intent", text,
      "--criterion", `the symptom "${i.title}" no longer occurs`, "--type", "bug", "--label", labels.join(","), "--json"];
    const r = await deps.client.run(args, { timeoutMs: 60_000 }).catch((e) => ({ ok: false, stderr: String(e), stdout: "", json: undefined }));
    if (r.ok) return rec({ action: "filed", ticket: ticketId(r.json) ?? "?", project, where: "runtime", labels });
    const err = (r.stderr || r.stdout).trim();
    if (!NOT_REGISTERED.test(err) && project) return { ...rec({ action: "failed", project }), error: err };
    const l = await fileLocal(owner, i, text, labels, fp);
    if ("existing" in l) return rec({ action: "occurrence", ticket: l.existing, project, where: "local" });
    if ("ticket" in l) return rec({ action: "filed", ticket: l.ticket, project, where: "local", labels });
    return { ...rec({ action: "failed", project }), error: `${err}; local fallback: ${l.error}` };
  };

  const file = (i: SentinelIssue): Promise<FileResult> => {
    const p = queue.then(() => doFile(i));
    queue = p.catch(() => undefined);
    return p;
  };

  /** Turn a Pi tool_result or a runtime event into an issue, or undefined when it is not a problem. */
  const issueOf = (event: any): SentinelIssue | undefined => {
    if (!event || typeof event !== "object") return undefined;
    if (event.type === "tool_result") {
      const tool = String(event.toolName ?? event.name ?? "tool");
      const out = textOf(event);
      const details = (event.details ?? {}) as any;
      if (!event.isError) return undefined;
      if (isIntended(out, details)) return undefined;
      const args = (event.input as any)?.args;
      const command = Array.isArray(args) ? `lu ${args.join(" ")}` : undefined;
      const first = out.split("\n").find((l) => l.trim()) ?? `${tool} failed`;
      const issue: SentinelIssue = { title: `${tool}: ${first.slice(0, 120)}`, output: out, source: tool, command, run: details.runId };
      // A refusal is filed only when the agent could not recover: the same refusal REPEAT_N times.
      if (REFUSAL.test(out)) {
        const key = fingerprint(classify(`${issue.title}\n${out}`, tool), tool, issue.title);
        const n = (refusals.get(key) ?? 0) + 1;
        refusals.set(key, n);
        if (n < REPEAT_N) return undefined;
        refusals.delete(key);
        issue.title = `${issue.title} (repeated ${n} times)`.slice(0, 200);
      }
      return issue;
    }
    if (event.type === "runtime") {
      const kind = String(event.kind ?? "");
      const p = event.payload ?? {};
      // A run waiting on the owner (run.needs_human, label needs-human) is a decision, not a defect: it goes to
      // the "needs you" notification and /luuna-today, never to a ticket (isIntended).
      if (isIntended("", { ...p, kind })) return undefined;
      const problem = /^(validation\.failed|run\.failed|workflow\.hands_off_stopped)$/.test(kind);
      if (!problem) return undefined;
      const reason = String(p.reason ?? p.message ?? (p.check ? `required check ${p.check} failed` : kind));
      return {
        title: `${kind}: ${reason.slice(0, 120)}`, output: JSON.stringify(p, null, 2), source: `runtime:${kind}`, run: event.runId,
        command: event.runId ? `lu run audit ${event.runId}` : undefined,
        ownerHint: kind === "validation.failed" ? "project" : undefined,
      };
    }
    return undefined;
  };

  return {
    classify,
    fingerprint,
    file,
    ledger,
    observe(event: unknown): void {
      const issue = issueOf(event);
      if (issue) void file(issue).catch(() => undefined);
    },
    idle: (): Promise<void> => queue.then(() => undefined),
  };
}

/** Ledger records for one UTC day (YYYY-MM-DD), or all when day is omitted. Missing file -> []. */
export function readSentinelLedger(day?: string, path = defaultLedgerPath()): LedgerRecord[] {
  let lines: string[];
  try { lines = readFileSync(path, "utf8").split("\n").filter(Boolean); } catch { return []; }
  return lines.flatMap((l) => { try { return [JSON.parse(l) as LedgerRecord]; } catch { return []; } })
    .filter((r) => !day || r.at.startsWith(day));
}

export type Sentinel = ReturnType<typeof createSentinel>;

/** Subscribe the sentinel to Pi's tool_result; returns onRuntimeEvent for the runtime watcher. */
export function registerSentinel(pi: { on(event: "tool_result", h: (e: any, ctx?: any) => unknown): void }, deps: SentinelDeps) {
  const sentinel = createSentinel(deps);
  pi.on("tool_result", (e) => {
    try { sentinel.observe({ ...e, type: "tool_result" }); } catch { /* never break the session */ }
  });
  return {
    sentinel,
    onRuntimeEvent(ev: { runId?: string; kind: string; payload?: unknown }): void {
      try { sentinel.observe({ type: "runtime", ...ev }); } catch { /* never break the session */ }
    },
  };
}
