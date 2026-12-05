/**
 * Finding `lu` calls inside a bash command, so runtime verbs typed into bash can be refused.
 *
 * Without the runtime's address, a runtime verb such as `lu plan list` mints a token and starts
 * the Luuna runtime in the background. This extension promises no runtime, so it refuses those.
 * The parse is deliberately simple: split on shell separators, look at the first word(s) of
 * each segment. It is a guard against mistakes, not a sandbox.
 */

const SEPARATORS = /\|\||&&|;|\||\n|&|\$\(|`|\(|\)/;

/** Words after `lu`/`luuna` in each command segment that starts with one. */
export function luCalls(command: string): string[][] {
  const calls: string[][] = [];
  for (const raw of command.split(SEPARATORS)) {
    const words = tokenize(raw);
    // Skip leading env assignments and common wrappers.
    let i = 0;
    while (i < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]!)) i++;
    while (i < words.length && ["sudo", "env", "exec", "command", "time", "nohup"].includes(words[i]!)) i++;
    const head = words[i];
    if (!head) continue;
    const base = head.split("/").pop()!;
    if (base === "lu" || base === "luuna" || base === "luuna-tui") calls.push(words.slice(i + 1));
  }
  return calls;
}

function tokenize(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

/** Calls that are always fine: help pages and the no-runtime top-level words. */
export function harmless(words: readonly string[]): boolean {
  if (words.length === 0) return true; // bare `lu` prints help when not on a terminal
  if (words.includes("--help") || words.includes("-h")) return true;
  return ["help", "prime", "--component-verb"].includes(words[0]!);
}
