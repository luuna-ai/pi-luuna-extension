/**
 * Runtime mode: finding and running `lu` against the Luuna runtime (docs/runtime-mode.md).
 *
 * Unlike local mode (src/lu.ts), the launcher is allowed here: it starts the runtime and loads
 * credentials. LUUNA_URL / LUUNA_API_TOKEN and friends stay in the environment; their values are
 * never printed. Every call is an argv array (no shell). `run()` and `follow()` refuse verbs that
 * are not allowlisted or are forbidden, so no caller can bypass the allowlist.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { GROUP_SPAWN, killChild, runLu } from "./lu.ts";
import { isExecutingState } from "./run-states.ts";

export type RuntimeVerbRule = {
  readOnly: boolean;
  costs?: boolean;
  human?: "confirm";
  forbidden?: string;
};

export type RuntimeHealth = { status: string; build_identity: string; pi_version?: string };
export type RunEvent = { seq: number; kind: string; at?: string; payload?: unknown };

export interface RuntimeClient {
  readonly bin: string | undefined;
  readonly problem: string | undefined;
  /** Probes `lu health --json` with LUUNA_NO_AUTO_START=1 (a probe never starts the runtime), 5 s timeout. */
  health(signal?: AbortSignal): Promise<RuntimeHealth | { error: string }>;
  run(args: string[], opts?: { signal?: AbortSignal; timeoutMs?: number }):
    Promise<{ ok: boolean; code: number; json?: unknown; stdout: string; stderr: string; timedOut?: boolean }>;
  follow(runId: string, onEvent: (e: RunEvent) => void,
    opts: { signal: AbortSignal; after?: number; idleMs?: number }): Promise<{ ended: boolean; lastSeq: number }>;
}

const R: RuntimeVerbRule = { readOnly: true };
const W: RuntimeVerbRule = { readOnly: false };
const COST: RuntimeVerbRule = { readOnly: false, costs: true };
const HUMAN: RuntimeVerbRule = { readOnly: false, human: "confirm" };
const forbid = (reason: string): RuntimeVerbRule => ({ readOnly: false, forbidden: reason });

/** Single-word verbs. */
const TOP: Record<string, RuntimeVerbRule> = {
  health: R, doctor: R, home: R, board: R, projects: R, project: R, baselines: R, "show-ticket": R,
  scouting: R, "approval-policy": R, publication: R,
  scout: COST, "scouting-cancel": W, "approve-policy": W, baseline: COST,
  publish: HUMAN,
  "set-approval-policy": forbid("only a person writes the approval policy"),
  "remove-project": forbid("removing a project is the developer's decision"),
  confirm: forbid("confirming a manifest is the developer's decision"),
  register: forbid("registering a repository is the developer's decision"),
  "trust-repo-config": forbid("trusting repository config loosens protections; only a person does it"),
  shutdown: forbid("stopping the runtime affects every session"),
  migrate: forbid("migrating stores is the developer's decision"),
  "set-store-mode": forbid("changing the store mode is the developer's decision"),
};

/** Group verbs: group -> verb -> rule. A group missing a verb here is not allowlisted. */
const GROUPS: Record<string, Record<string, RuntimeVerbRule>> = {
  tickets: {
    list: R, show: R, source: R, search: R,
    adopt: W, create: W, reconcile: W, "reconcile-all": W,
    "close-ticket": HUMAN, "reopen-ticket": HUMAN, edit: HUMAN,
  },
  plan: { show: R, list: R, create: W, approve: HUMAN },
  run: {
    list: R, show: R, events: R, audit: R, candidate: R, diff: R, tasks: R, attempts: R,
    worktrees: R, artifact: R, follow: R,
    validate: COST, repair: COST, implement: COST,
    cancel: HUMAN,
  },
  repos: {
    exec: forbid("arbitrary commands in registered repositories are not for the agent"),
    "git-do": forbid("arbitrary git in registered repositories is not for the agent"),
  },
  agent: { token: forbid("agent tokens are credentials") },
};

/** Flags that take a value as the next argument (`--flag value`), global or verb-level. */
const VALUED_FLAGS = new Set([
  "--project", "-p", "--url", "--cwd",
  "--acknowledge-hash", "--approved-by", "--timeout", "--after", "--limit", "--ticket", "--plan",
]);

/** Every positional word of an lu argv, skipping flags (and a flag's value when it is `--flag value`). */
export function positionals(args: readonly string[]): string[] {
  const words: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith("-")) {
      if (!a.includes("=") && VALUED_FLAGS.has(a)) i++;
      continue;
    }
    words.push(a);
  }
  return words;
}

/** The leading verb words (at most two), from the same parser as positionals(); stops at `--`. */
export function verbWords(args: readonly string[]): string[] {
  const end = args.indexOf("--");
  return positionals(end >= 0 ? args.slice(0, end) : args).slice(0, 2);
}

/**
 * The verb and the positional arguments after it, e.g. `--project x plan approve p1 --hands-off`
 * -> {verb: ["plan","approve"], rest: ["p1"]}. A single-word verb (approve-policy) has a one-word verb.
 */
export function parseRuntimeArgs(args: readonly string[]): { verb: string[]; rest: string[] } {
  const all = positionals(args);
  const n = all[0] !== undefined && Object.hasOwn(GROUPS, all[0]) ? 2 : 1;
  return { verb: all.slice(0, n), rest: all.slice(n) };
}

/** The allowlist rule for an lu argv (without the binary), or undefined when not allowlisted. */
export function runtimeRule(args: string[]): RuntimeVerbRule | undefined {
  const [first, second] = verbWords(args);
  if (first === undefined) return forbid("`lu` with no arguments opens the interactive workbench");
  const group = GROUPS[first];
  if (group) return second === undefined ? undefined : group[second];
  return TOP[first];
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/** --lu-bin, then $LU_BIN, then PATH. The launcher is used as is. */
export function resolveRuntimeLu(explicit?: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = explicit || env.LU_BIN;
  if (override) {
    const p = resolve(expandHome(override));
    return executable(p) ? p : undefined;
  }
  const names = process.platform === "win32" ? ["lu.exe", "lu"] : ["lu"];
  for (const dir of (env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const p = resolve(dir, name);
      if (executable(p)) return p;
    }
  }
  return undefined;
}

/** Runtime environment: keeps LUUNA_* connection variables, drops git hook paths. */
export function runtimeEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // The launcher may start the runtime for a real verb; health() sets LUUNA_NO_AUTO_START=1 itself.
  const env: NodeJS.ProcessEnv = { ...base, LUUNA_CLI_NAME: "lu", GH_TELEMETRY: "false" };
  delete env.LUUNA_NO_AUTO_START;
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_NAMESPACE"]) delete env[key];
  return env;
}

/** Parse stdout as one JSON document, or as JSON lines (returns the array), or undefined. */
export function parseJsonOutput(stdout: string): unknown {
  const text = stdout.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    const lines = text.split("\n").filter((l) => l.trim());
    try {
      return lines.map((l) => JSON.parse(l));
    } catch {
      return undefined;
    }
  }
}

/** Convert one `lu run follow --json` line. Returns the event, a terminal summary, or undefined. */
export function parseFollowLine(line: string):
  { event: RunEvent } | { end: { lastSeq: number; state?: string } } | undefined {
  let o: any;
  try {
    o = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!o || typeof o !== "object") return undefined;
  if (typeof o.sequence === "number" && typeof o.type === "string") {
    return { event: { seq: o.sequence, kind: o.type, at: o.timestamp, payload: o.payload } };
  }
  if (typeof o.last_sequence === "number") return { end: { lastSeq: o.last_sequence, state: o.state } };
  return undefined;
}

/**
 * Events after which following is over for our purposes. The runtime's stream does not close on all of
 * them: a hands-off run that opened its PR stays `reviewed`, and `lu run follow` then waits forever.
 */
export const FOLLOW_END_KINDS = /^(run\.(completed|failed|cancelled|canceled|abandoned|interrupted)|publication\.(pr_opened|published)|workflow\.hands_off_stopped)$/;
/** No event for this long: ask `run show`; a run that is not executing ends the follow. */
export const FOLLOW_IDLE_MS = 15_000;
/** A run already settled when following started: return once its replayed history goes quiet this long. */
export const FOLLOW_REPLAY_QUIET_MS = 500;

export function createRuntimeClient(opts: { cwd: string; luBin?: string; env?: NodeJS.ProcessEnv }): RuntimeClient {
  const baseEnv = opts.env ?? process.env;
  const bin = resolveRuntimeLu(opts.luBin, baseEnv);
  const problem = bin ? undefined
    : "lu was not found (set --lu-bin or LU_BIN, or put lu on PATH); install Luuna to use runtime mode";
  const env = runtimeEnv(baseEnv);

  const refusal = (args: string[]): string | undefined => {
    const rule = runtimeRule(args);
    if (!rule) return `lu ${verbWords(args).join(" ")} is not on the runtime allowlist (docs/runtime-mode.md)`;
    if (rule.forbidden) return `lu ${verbWords(args).join(" ")} is forbidden for the agent: ${rule.forbidden}`;
    return undefined;
  };

  const exec = async (args: string[], o: { signal?: AbortSignal; timeoutMs?: number }, callEnv: NodeJS.ProcessEnv) => {
    if (!bin) return { ok: false, code: 127, stdout: "", stderr: problem! };
    const refused = refusal(args);
    if (refused) return { ok: false, code: 126, stdout: "", stderr: refused };
    const timeoutMs = o.timeoutMs ?? 120_000;
    const r = await runLu(bin, args, { cwd: opts.cwd, env: callEnv, signal: o.signal, timeoutMs });
    const stderr = r.timedOut ? `${r.stderr}\nTimed out after ${timeoutMs} ms`.trim() : r.stderr;
    const json = args.includes("--json") ? parseJsonOutput(r.stdout) : undefined;
    return { ok: r.code === 0 && !r.timedOut, code: r.code, json, stdout: r.stdout, stderr, timedOut: r.timedOut };
  };
  const probeEnv: NodeJS.ProcessEnv = { ...env, LUUNA_NO_AUTO_START: "1" };

  const client: RuntimeClient = {
    bin,
    problem,
    run: (args, o = {}) => exec(args, o, env),
    async health(signal) {
      const r = await exec(["health", "--json"], { signal, timeoutMs: 5_000 }, probeEnv);
      if (!r.ok) return { error: (r.stderr || r.stdout).trim() || `lu health exited ${r.code}` };
      const j = r.json as any;
      if (!j || typeof j.status !== "string") return { error: "lu health --json returned no status" };
      return { status: j.status, build_identity: String(j.build_identity ?? ""), pi_version: j.pi_version };
    },
    follow(runId, onEvent, o) {
      let lastSeq = o.after ?? 0;
      if (!bin) return Promise.reject(new Error(problem));
      const args = ["run", "follow", runId, "--after", String(lastSeq), "--json"];
      if (o.signal.aborted) return Promise.resolve({ ended: false, lastSeq });
      const idleMs = o.idleMs ?? FOLLOW_IDLE_MS;
      return new Promise((resolveP, reject) => {
        const child = spawn(bin, args, { cwd: opts.cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, ...GROUP_SPAWN });
        let ended = false;
        let done = false;
        let buf = "";
        let stderr = "";
        /** Set when `run show` says the run is not executing: the stream is only replaying history. */
        let settledState: string | undefined;
        let idle: ReturnType<typeof setTimeout> | undefined;
        const showCtl = new AbortController();
        // Resolve once, then stop the child without waiting for its close (it may never close).
        const finish = (result: { ended: boolean; lastSeq: number } | Error) => {
          if (done) return;
          done = true;
          clearTimeout(idle);
          showCtl.abort();
          o.signal.removeEventListener("abort", onAbort);
          killChild(child);
          if (result instanceof Error) reject(result);
          else resolveP(result);
        };
        const settledNow = (state: unknown) => typeof state === "string" && !!state && !isExecutingState(state);
        const check = async () => {
          if (done) return;
          if (settledState !== undefined) return finish({ ended: true, lastSeq });
          const r = await client.run(["run", "show", runId, "--json"], { signal: showCtl.signal, timeoutMs: 15_000 }).catch(() => undefined);
          if (done) return;
          const state = (r?.json as any)?.state ?? (r?.json as any)?.status;
          if (r?.ok && settledNow(state)) return finish({ ended: true, lastSeq });
          arm();
        };
        // After an event (or none) for the quiet period: a settled run ends; a live one keeps following.
        const arm = () => {
          clearTimeout(idle);
          if (done) return;
          idle = setTimeout(() => void check(), settledState !== undefined ? FOLLOW_REPLAY_QUIET_MS : idleMs);
          idle.unref?.();
        };
        const handle = (line: string) => {
          if (done || !line.trim()) return;
          const p = parseFollowLine(line);
          if (!p) return;
          if ("event" in p) {
            if (p.event.seq <= lastSeq) return;
            lastSeq = p.event.seq;
            onEvent(p.event);
            if (FOLLOW_END_KINDS.test(p.event.kind)) {
              ended = true;
              return finish({ ended: true, lastSeq });
            }
            arm();
          } else {
            ended = true;
            lastSeq = Math.max(lastSeq, p.end.lastSeq);
            finish({ ended: true, lastSeq });
          }
        };
        const onAbort = () => finish({ ended: false, lastSeq });
        o.signal.addEventListener("abort", onAbort, { once: true });
        // Already settled (e.g. `reviewed` after its PR opened)? Then replay the history and return.
        void client.run(["run", "show", runId, "--json"], { signal: showCtl.signal, timeoutMs: 15_000 }).then((r) => {
          const state = (r.json as any)?.state ?? (r.json as any)?.status;
          if (!done && r.ok && settledNow(state)) {
            settledState = state;
            arm();
          }
        }, () => {});
        arm();
        child.stdout.setEncoding("utf8").on("data", (d: string) => {
          buf += d;
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            handle(buf.slice(0, i));
            buf = buf.slice(i + 1);
          }
        });
        child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
        child.on("error", (e) => finish(e));
        child.on("close", (code) => {
          if (done) return;
          handle(buf);
          if (done) return;
          if (o.signal.aborted) return finish({ ended, lastSeq });
          if (code !== 0 && !ended) {
            return finish(new Error(`lu run follow ${runId} exited ${code}: ${stderr.trim().slice(0, 2000)}`
              + `\nResume with: lu run follow ${runId} --after ${lastSeq} --json`));
          }
          finish({ ended, lastSeq });
        });
      });
    },
  };
  return client;
}
