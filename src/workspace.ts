import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { promisify } from "node:util";
import { scrubbedEnv } from "./lu.ts";
import { GROUPS, type Group } from "./verbs.ts";

export const STORE: Record<Group, string> = {
  tickets: ".luuna/missions", memory: ".luuna/atlas", prompts: ".luuna/beacon", intent: ".luuna/roots",
};

const exec = promisify(execFile);
export async function git(cwd: string, args: string[], timeout = 15_000): Promise<string> {
  const { stdout } = await exec("git", args, { cwd, env: scrubbedEnv(), timeout, windowsHide: true });
  return stdout.trimEnd();
}

export interface Workspace {
  root: string;
  commonDir?: string;
  linked: boolean;
}

export async function workspace(cwd: string): Promise<Workspace> {
  try {
    const paths = await git(cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-dir", "--git-common-dir"]);
    const [root, gitDir, commonDir] = paths.split(/\r?\n/);
    if (root && gitDir && commonDir) return { root, commonDir, linked: gitDir !== commonDir };
  } catch {
    // Luuna can also initialize a standalone directory.
  }
  return { root: resolve(cwd), linked: false };
}

export function hasStore(root: string, group: Group): boolean {
  return statSync(join(root, STORE[group], "config.yaml"), { throwIfNoEntry: false })?.isFile() ?? false;
}

export function configuredRepos(setting: string, cwd: string): string[] {
  return [cwd, ...setting.split(delimiter).filter(Boolean)].map(path => resolve(cwd, path));
}

/** Only include the four Luuna stores in the commit, including newly created files. */
export async function syncStores(ws: Workspace): Promise<string> {
  if (!ws.commonDir) throw new Error("Store sync needs a Git working tree.");
  if (ws.linked) throw new Error("Sync from the main checkout. Luuna can share Missions and Atlas there.");
  const paths = GROUPS.map(group => STORE[group]);
  const changed: string[] = [];
  for (const path of paths) {
    if (await git(ws.root, ["status", "--porcelain", "--", path])) changed.push(path);
  }
  if (!changed.length) return "Luuna stores are up to date.";
  // Include new files in the path-limited commit. The caller's other staged paths stay staged.
  await git(ws.root, ["add", "--intent-to-add", "--ignore-removal", "--", ...changed]);
  return git(ws.root, ["commit", "--only", "-m", "Sync Luuna stores", "--", ...changed], 120_000);
}

export function directoryExists(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}
