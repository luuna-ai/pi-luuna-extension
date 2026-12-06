/**
 * Usage forms of the allowlisted runtime verbs, with their real argument order, so a refused or
 * malformed call (live trial: `approval-policy show <project>`) gets the closest valid forms back
 * instead of a guess. `<x>` is required, `[x]` optional, `...` any number. Verbs whose arguments are
 * not listed here are not arity-checked.
 */
import { parseRuntimeArgs, runtimeRule } from "./runtime-client.ts";

export const RUNTIME_USAGE: Record<string, string> = {
  health: "health",
  doctor: "doctor ...",
  home: "home ...",
  board: "board ...",
  projects: "projects",
  project: "project <project>",
  baselines: "baselines <project>",
  baseline: "baseline <project> <repository>",
  "show-ticket": "show-ticket <ticket>",
  scouting: "scouting <scouting-id>",
  "scouting-cancel": "scouting-cancel <scouting-id>",
  "approval-policy": "approval-policy <project>",
  "approve-policy": "approve-policy <plan>",
  publication: "publication <run>",
  publish: "publish <run>",
  scout: "scout <ticket>",
  "tickets list": "tickets list ...",
  "tickets show": "tickets show <ticket>",
  "tickets source": "tickets source <ticket>",
  "tickets adopt": "tickets adopt <issue|all>",
  "tickets create": "tickets create ...",
  "plan show": "plan show <plan>",
  "plan list": "plan list ...",
  "plan create": "plan create ...",
  "plan approve": "plan approve <plan> --hands-off",
  "run list": "run list ...",
  "run show": "run show <run>",
  "run events": "run events <run>",
  "run audit": "run audit <run>",
  "run candidate": "run candidate <run>",
  "run diff": "run diff <run>",
  "run tasks": "run tasks <run>",
  "run attempts": "run attempts <run>",
  "run worktrees": "run worktrees <run>",
  "run artifact": "run artifact <run> <name>",
  "run follow": "run follow <run>",
  "run validate": "run validate <run>",
  "run repair": "run repair <run>",
  "run implement": "run implement <plan>",
  "run cancel": "run cancel <run>",
};

/**
 * Common wrong forms an agent reaches for, mapped to the real verb (live trial: `run scouting <id>`
 * was refused and the agent filed a dogfood ticket instead of retrying). Keys are the wrong leading
 * words; the rest of the arguments is kept.
 */
const ALIASES: Array<[string[], string[]]> = [
  [["run", "scouting"], ["scouting"]],
  [["run", "scout"], ["scout"]],
  [["run", "baselines"], ["baselines"]],
  [["run", "baseline"], ["baseline"]],
  [["baseline", "list"], ["baselines"]],
  [["approval-policy", "show"], ["approval-policy"]],
  [["plan", "approve-policy"], ["approve-policy"]],
  [["run", "approve-policy"], ["approve-policy"]],
  [["run", "publication"], ["publication"]],
  [["ticket", "show"], ["tickets", "show"]],
  [["scouting", "show"], ["scouting"]],
  [["status"], ["home"]],
  [["whoami"], ["health"]],
  [["info"], ["health"]],
];

/** The corrected args and a note for the model when args start with a known wrong form; else undefined. */
export function aliasOf(args: string[]): { args: string[]; note: string } | undefined {
  // No early return on a known verb: `approval-policy show <p>` parses as approval-policy with extra args.
  for (const [from, to] of ALIASES) {
    if (from.every((w, i) => args[i] === w)) {
      const fixed = [...to, ...args.slice(from.length)];
      if (!runtimeRule(fixed)) continue;
      const shown = fixed.filter((a) => a !== "--json");
      const extra = from[0] === "status" ? " `lu health` shows the runtime's own status and build." : "";
      return { args: fixed, note: `Ran \`lu ${shown.join(" ")}\`, the real form of \`lu ${from.join(" ")}\`.${extra}` };
    }
  }
  return undefined;
}

/** Ids the extension knows (the watcher's most relevant recent run), to fill a retry the caller left short. */
export interface KnownIds {
  run?: string;
  ticket?: string;
  plan?: string;
  scouting?: string;
  project?: string;
}

/** Placeholder -> which known id fills it, and how a person finds one. */
const SLOTS: Record<string, { key?: keyof KnownIds; find: string }> = {
  "<run>": { key: "run", find: "lu run list" },
  "<ticket>": { key: "ticket", find: "lu tickets list" },
  "<plan>": { key: "plan", find: "lu plan list" },
  "<scouting-id>": { key: "scouting", find: "lu run list (the scouting-… runs)" },
  "<project>": { key: "project", find: "lu projects" },
  "<repository>": { find: "lu project <project>" },
  "<name>": { find: "lu run show <run> (its artifacts)" },
  "<issue|all>": { find: "lu tickets query" },
};

/**
 * The exact corrected call for a refused one: the closest usage's verb with the caller's ids, any
 * missing required id filled from `known`. When a required id is still missing it says so instead of
 * emitting a call that would fail: "retry needs <run>: find one with lu run list, then {...}".
 */
export function retryFor(args: string[], known: KnownIds = {}): string | undefined {
  const { verb, rest } = parseRuntimeArgs(args);
  const words = [...verb, ...rest];
  const best = closestUsages(words, 1)[0];
  if (!best) return undefined;
  const parts = best.split(" ");
  const bestVerb = parts.filter((p) => !/^[<[]|^\.\.\.$|^--/.test(p));
  const required = parts.filter((p) => p.startsWith("<"));
  // Drop the caller's words that are part of either verb; keep their ids and flags.
  const keep = words.filter((w) => !bestVerb.includes(w) && !verb.includes(w));
  const ids = keep.filter((w) => !w.startsWith("-"));
  const flags = keep.filter((w) => w.startsWith("-"));
  const filled: string[] = [];
  const missing: string[] = [];
  required.forEach((slot, i) => {
    const given = ids[i];
    const fromKnown = SLOTS[slot]?.key ? known[SLOTS[slot]!.key!] : undefined;
    if (given) filled.push(given);
    else if (fromKnown) filled.push(fromKnown);
    else {
      missing.push(slot);
      filled.push(slot);
    }
  });
  const call = [...bestVerb, ...filled, ...ids.slice(required.length), ...flags];
  if (missing.length) {
    const how = missing.map((m) => `${m}: find one with ${SLOTS[m]?.find ?? "lu home"}`).join("; ");
    return `retry needs ${missing.join(" ")} (${how}), then ${JSON.stringify({ args: call })}`;
  }
  return `retry: ${JSON.stringify({ args: call })}`;
}

/** [min, max] positional arguments after the verb, or undefined when not checked. */
function arity(usage: string): [number, number] | undefined {
  const parts = usage.split(" ").filter((p) => /^[<[]|^\.\.\.$/.test(p));
  if (parts.includes("...")) return undefined;
  const req = parts.filter((p) => p.startsWith("<")).length;
  return [req, parts.length];
}

function distance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return d[b.length]!;
}

/** Up to `n` usage forms closest to the words given (shared words first, then spelling). */
export function closestUsages(words: string[], n = 4): string[] {
  const ws = words.slice(0, 3).map((w) => w.toLowerCase());
  const score = (key: string) => {
    const kws = key.split(" ");
    // A word or a hyphen part shared ("policy" in approval-policy) counts as shared.
    const shared = kws.filter((k) => ws.includes(k) || k.split("-").some((part) => part.length > 3 && ws.includes(part))).length;
    const spell = Math.min(...kws.flatMap((k) => ws.map((w) => distance(k, w) / Math.max(k.length, w.length))));
    return (kws[0] === ws[0] ? -2 : 0) - shared + spell;
  };
  return Object.keys(RUNTIME_USAGE)
    .map((k) => [k, score(k)] as const)
    .sort((a, b) => a[1] - b[1])
    .slice(0, n)
    .map(([k]) => RUNTIME_USAGE[k]!);
}

/**
 * Why these args are not a valid runtime call, with the closest valid forms; undefined when they
 * look valid. Unknown verbs and wrong argument counts are reported; forbidden verbs are left to the
 * allowlist's own message.
 */
export function usageProblem(args: string[], known: KnownIds = {}): string | undefined {
  const { verb, rest } = parseRuntimeArgs(args);
  const words = [...verb, ...rest];
  // Repository discovery has no verb of its own: `project <id>` lists a project's repositories.
  const repoHint = words.some((w) => /^repo(sitor(y|ies))?s?$/i.test(w))
    ? " Repositories: `lu project <project>` lists a project's repositories (baseline and the others default to this checkout's project)."
    : "";
  const forms = () => `Closest valid forms: ${closestUsages(words).map((u) => `lu ${u}`).join(" · ")}.${repoHint}`;
  const rule = runtimeRule(args);
  if (!rule) return `\`lu ${args.join(" ")}\` is not an allowlisted runtime verb. ${forms()}\n${retryFor(args, known) ?? ""}`.trimEnd();
  if (rule.forbidden) return undefined;
  const usage = RUNTIME_USAGE[verb.join(" ")];
  const ar = usage ? arity(usage) : undefined;
  if (!usage || !ar) return undefined;
  // Only extra arguments are refused: some callers omit an optional project (`baselines --json`).
  if (rest.length > ar[1]) {
    const got = rest.length ? `got ${rest.length} argument(s) (${rest.join(" ")})` : "got none";
    const fixed = [...verb, ...rest.slice(0, ar[1])];
    return `\`lu ${args.join(" ")}\`: usage is \`lu ${usage}\`; ${got}. ${forms()}\nretry: ${JSON.stringify({ args: fixed })}`;
  }
  return undefined;
}
