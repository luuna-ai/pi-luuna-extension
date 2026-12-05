/**
 * Finding and running the `lu` binary.
 *
 * Every call is an argv array (no shell), runs at the repository root, and gets an environment
 * with Luuna's runtime credentials removed, so `lu` can never reach or start the runtime.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/** Environment variables that would let `lu` reach the Luuna runtime or its secrets. */
export const RUNTIME_ENV = [
  "LUUNA_URL",
  "LUUNA_API_TOKEN",
  "LUUNA_GITHUB_TOKEN",
  "LUUNA_PI_AUTH_FILE",
];

export interface LuResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface RunOptions {
  cwd: string;
  stdin?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Intent identity for agent verbs, e.g. "agent:pi". */
  agent?: string;
}

/** Look for `lu` in: explicit path, $LU_BIN, then $PATH. */
export function resolveLu(explicit?: string): string | undefined {
  const candidates = [explicit, process.env.LU_BIN].filter(Boolean) as string[];
  for (const c of candidates) if (existsSync(c)) return c;
  const names = process.platform === "win32" ? ["lu.exe", "lu.cmd", "lu"] : ["lu"];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const n of names) {
      const p = join(dir, n);
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

export function scrubbedEnv(agent?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LUUNA_CLI_NAME: "lu" };
  for (const k of RUNTIME_ENV) delete env[k];
  if (agent) env.ROOTS_AGENT = agent;
  return env;
}

export function runLu(bin: string, args: readonly string[], opts: RunOptions): Promise<LuResult> {
  return new Promise((resolve) => {
    const child = spawn(bin, [...args], {
      cwd: opts.cwd,
      env: scrubbedEnv(opts.agent),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
      resolve({ code, stdout, stderr, timedOut });
    };
    const onAbort = () => child.kill("SIGTERM");
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, opts.timeoutMs ?? 120_000);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    child.on("error", (e) => {
      stderr += String(e);
      finish(127);
    });
    child.on("close", (code) => finish(code ?? 1));
    child.stdin.on("error", () => {});
    child.stdin.end(opts.stdin ?? "");
  });
}

/** Repository root for a folder (git toplevel), or the folder itself outside git. */
export async function repoRoot(cwd: string): Promise<string> {
  const r = await new Promise<LuResult>((resolve) => {
    const c = spawn("git", ["rev-parse", "--show-toplevel"], { cwd, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    c.stdout.setEncoding("utf8").on("data", (d: string) => (out += d));
    c.on("error", () => resolve({ code: 1, stdout: "", stderr: "", timedOut: false }));
    c.on("close", (code) => resolve({ code: code ?? 1, stdout: out, stderr: "", timedOut: false }));
  });
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : cwd;
}

/**
 * Ask `lu` whether these words are a local verb (`lu --component-verb …`, ADR 0078). Exit 0 means
 * it runs in process with no runtime. Results are cached per binary.
 */
export class LocalVerbProbe {
  private cache = new Map<string, Promise<boolean>>();
  private bin: string;
  constructor(bin: string) {
    this.bin = bin;
  }
  isLocal(words: readonly string[], cwd: string): Promise<boolean> {
    const key = words.slice(0, 2).join(" ");
    let hit = this.cache.get(key);
    if (!hit) {
      hit = runLu(this.bin, ["--component-verb", ...words.slice(0, 2)], { cwd, timeoutMs: 15_000 }).then(
        (r) => r.code === 0,
      );
      this.cache.set(key, hit);
    }
    return hit;
  }
}

/**
 * The extension needs an `lu` with the one command map and Intent folded in (ADR 0078, 0080).
 * Older builds answer exit 1 for these probes.
 */
export async function handshake(bin: string, cwd: string): Promise<{ ok: boolean; problem?: string }> {
  const probe = new LocalVerbProbe(bin);
  const tickets = await probe.isLocal(["tickets", "ready"], cwd);
  const intent = await probe.isLocal(["intent", "list"], cwd);
  if (!tickets) return { ok: false, problem: "this lu is too old (no local `lu tickets` verbs); update Luuna" };
  if (!intent) return { ok: false, problem: "this lu is too old (no `lu intent`); update Luuna" };
  return { ok: true };
}

/** A per-repository queue, so two writes to the same .luuna/ never overlap in this process. */
export class RepoLock {
  private tails = new Map<string, Promise<unknown>>();
  async run<T>(root: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(root) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.tails.set(root, next.catch(() => {}));
    return next;
  }
}
