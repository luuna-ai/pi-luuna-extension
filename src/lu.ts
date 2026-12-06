/**
 * Finding and running the `lu` binary.
 *
 * Every call is an argv array (no shell), runs at the repository root, and gets an environment
 * with Luuna's runtime connection variables removed. LocalVerbProbe checks the native dispatch map.
 */
import { spawn } from "node:child_process";
import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";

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
  /** Replace the scrubbed environment entirely (runtime mode). Local mode never sets this. */
  env?: NodeJS.ProcessEnv;
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** The source-install launcher can start the runtime even for --component-verb.
 * Resolve its configured native client without executing the launcher or loading credentials. */
function localClient(path: string): string | undefined {
  if (!executable(path)) return undefined;
  try {
    if (statSync(path).size <= 4096 &&
        readFileSync(path, "utf8").includes('exec python3 "$HOME/.config/luuna/launch.py" client "$@"')) {
      const settings = process.env.LUUNA_LAUNCH_CONFIG || join(homedir(), ".config/luuna/runtime.json");
      const config = JSON.parse(readFileSync(settings, "utf8"));
      const repo = expandHome(process.env.LUUNA_REPO || config.repository);
      const target = expandHome(process.env.CARGO_TARGET_DIR || config.target_dir || "target");
      const client = resolve(repo, target, "debug", "luuna-tui");
      return executable(client) ? client : undefined;
    }
  } catch {
    return undefined;
  }
  return resolve(path);
}

/** Look for lu in the explicit path, $LU_BIN, or PATH. Respect an explicit override. */
export function resolveLu(explicit?: string): string | undefined {
  const override = explicit || process.env.LU_BIN;
  if (override) return localClient(expandHome(override));
  const names = process.platform === "win32" ? ["lu.exe", "lu"] : ["lu"];
  for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const name of names) {
      const path = resolve(dir, name);
      if (executable(path)) return localClient(path);
    }
  }
  return undefined;
}

export function scrubbedEnv(agent?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, LUUNA_CLI_NAME: "lu", LUUNA_NO_AUTO_START: "1" };
  for (const k of RUNTIME_ENV) delete env[k];
  // Git hooks can export the invoking repository’s paths. The checkout is chosen by cwd.
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_NAMESPACE"]) delete env[key];
  // Atlas can consult gh for the current PR when priming a branch.
  env.GH_TELEMETRY = "false";
  if (agent) {
    env.ROOTS_AGENT = agent;
    env.LUUNA_ROOTS_AGENT = agent;
  }
  return env;
}

/**
 * Spawn options for lu children: on POSIX each child leads its own process group (detached), so
 * killChild can stop the whole tree. `lu` is often the launcher (sh -> python3 launch.py), which
 * starts the real luuna-tui as a grandchild; killing only the launcher pid orphans it.
 */
export const GROUP_SPAWN = process.platform === "win32" ? {} : { detached: true };

function signalTree(child: import("node:child_process").ChildProcess, sig: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === "win32") {
    try {
      spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } catch {
      /* gone */
    }
    return;
  }
  try {
    process.kill(-pid, sig);
    return;
  } catch {
    /* no such group (not detached, or already gone) */
  }
  try {
    if (child.exitCode === null && child.signalCode === null) child.kill(sig);
  } catch {
    /* gone */
  }
}

/**
 * Stop a child and everything it started: SIGTERM to its process group now, SIGKILL to the group
 * after graceMs. Never waits; the timer does not hold the process. Safe on a child that already
 * exited: its group may still hold a grandchild (a follow that ended on pr_opened), so the group is
 * signalled regardless.
 */
export function killChild(child: import("node:child_process").ChildProcess, graceMs = 2_000): void {
  signalTree(child, "SIGTERM");
  if (process.platform !== "win32") {
    const t = setTimeout(() => signalTree(child, "SIGKILL"), graceMs);
    t.unref?.();
  }
  // Drop our ends of the pipes so an orphaned grandchild holding them cannot keep us alive.
  child.stdout?.destroy();
  child.stderr?.destroy();
  child.stdin?.destroy();
}

export function runLu(bin: string, args: readonly string[], opts: RunOptions): Promise<LuResult> {
  if (opts.signal?.aborted) return Promise.resolve({ code: 130, stdout: "", stderr: "Cancelled", timedOut: false });
  return new Promise((resolve) => {
    const child = spawn(bin, [...args], {
      cwd: opts.cwd,
      env: opts.env ?? scrubbedEnv(opts.agent),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      ...GROUP_SPAWN,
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
    // On abort or timeout, answer at once and never wait for the child's close: a child that ignores
    // SIGTERM (or keeps its pipes open) would otherwise hold the caller forever. SIGKILL follows in 2 s.
    const stop = (code: number) => {
      finish(code);
      killChild(child);
    };
    const onAbort = () => stop(130);
    const timer = setTimeout(() => {
      timedOut = true;
      stop(124);
    }, opts.timeoutMs ?? 120_000);
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    child.on("error", (e) => {
      stderr += String(e);
      finish(127);
    });
    child.on("close", (code) => {
      finish(opts.signal?.aborted ? 130 : code ?? 1);
      // The launcher may have left a grandchild in its group; the runtime daemon runs in its own session.
      killChild(child);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(opts.stdin ?? "");
  });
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
    const key = JSON.stringify(words.slice(0, 2));
    let hit = this.cache.get(key);
    if (!hit) {
      hit = runLu(this.bin, ["--component-verb", ...words.slice(0, 2)], { cwd, timeoutMs: 15_000 }).then(
        (r) => r.code === 0,
      );
      this.cache.set(key, hit);
    }
    return hit;
  }
  async run(words: readonly string[], opts: RunOptions): Promise<LuResult> {
    if (!await this.isLocal(words, opts.cwd)) {
      return { code: 1, stdout: "", stderr: `Installed lu does not recognize ${words.slice(0, 2).join(" ")} as local. Update Luuna.`, timedOut: false };
    }
    return runLu(this.bin, words, opts);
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
    this.tails.set(root, next);
    try {
      return await next;
    } finally {
      if (this.tails.get(root) === next) this.tails.delete(root);
    }
  }
}
