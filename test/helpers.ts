import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveLu } from "../src/lu.ts";

export const LU = resolveLu();

/** A fresh git repository with an empty HOME, so a test can prove nothing was written there. */
export function scratchRepo(): { repo: string; home: string } {
  const base = mkdtempSync(join(tmpdir(), "pi-luuna-test-"));
  const repo = join(base, "repo");
  const home = join(base, "home");
  execFileSync("mkdir", ["-p", repo, home]);
  const git = (...a: string[]) => execFileSync("git", a, { cwd: repo, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("commit", "-q", "--allow-empty", "-m", "init");
  return { repo, home };
}
