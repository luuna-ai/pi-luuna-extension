/**
 * Which `lu` verbs the model may call, per group, and how carefully.
 *
 * Only *local* verbs are listed: the ones `lu` runs in process on the repository's `.luuna/`
 * folder, with no runtime and no credentials (ADR 0076, 0078 in luuna-ai/luuna). Runtime verbs
 * (`lu tickets list`, `lu plan …`, `lu run …`, `lu repos …`, `lu explore …`) are never reachable.
 *
 * Verbs left out on purpose:
 * - setup/onboard/guard/hook: installers and hook handlers for other agents; this extension is the
 *   Pi integration, so the model never needs them.
 * - intent plant/think/flow/adopt/tend: human verbs that open an editor or interactive session.
 * - intent commit/status/compost/tier/mv/link/unlink: decisions about human intent. Agents ask,
 *   note and propose; only a person decides (ADR 0080).
 */

export type Group = "tickets" | "memory" | "prompts" | "intent";

export interface VerbRule {
  /** Changes files under .luuna/ (runs one at a time per repository). */
  writes?: boolean;
  /** Deletes, archives or commits: the person must confirm in the UI first. */
  confirm?: boolean;
  /** Acts as the agent identity in Intent (sets ROOTS_AGENT). */
  agent?: boolean;
  /** Needs `--as <identity>`; the extension adds the agent identity when the model leaves it out. */
  asFlag?: boolean;
}

export const VERBS: Record<Group, Record<string, VerbRule>> = {
  tickets: {
    query: {},
    "new-issue": { writes: true },
    "show-issue": {},
    ready: {},
    blocked: {},
    search: {},
    stats: {},
    claim: { writes: true, asFlag: true },
    update: { writes: true },
    close: { writes: true },
    block: { writes: true },
    unblock: { writes: true },
    dep: { writes: true },
    label: { writes: true },
    breakdown: { writes: true },
    "issue-templates": { writes: true },
    prime: {},
    doctor: {},
    config: { writes: true },
    init: { writes: true },
  },
  memory: {
    record: { writes: true },
    edit: { writes: true },
    outcome: { writes: true },
    query: {},
    search: {},
    show: {},
    prime: {},
    recent: {},
    status: {},
    stale: {},
    rank: {},
    learn: {},
    diff: {},
    audit: {},
    validate: {},
    doctor: {},
    move: { writes: true },
    restore: { writes: true },
    "add-domain": { writes: true },
    config: { writes: true },
    init: { writes: true },
    compact: { writes: true, confirm: true },
    prune: { writes: true, confirm: true },
    archive: { writes: true, confirm: true },
    delete: { writes: true, confirm: true },
    "delete-domain": { writes: true, confirm: true },
  },
  prompts: {
    query: {},
    create: { writes: true },
    update: { writes: true },
    show: {},
    resolve: {},
    history: {},
    diff: {},
    tree: {},
    pin: { writes: true },
    unpin: { writes: true },
    stats: {},
    validate: {},
    schema: { writes: true },
    emit: { writes: true },
    import: { writes: true },
    skill: { writes: true },
    agent: { writes: true },
    bundle: { writes: true },
    prime: {},
    doctor: {},
    config: { writes: true },
    init: { writes: true },
    archive: { writes: true, confirm: true },
  },
  intent: {
    init: { writes: true },
    scan: {},
    context: {},
    prime: {},
    drift: {},
    "show-idea": {},
    blame: {},
    list: {},
    queue: {},
    log: {},
    view: {},
    verify: {},
    ask: { writes: true, agent: true },
    note: { writes: true, agent: true },
    propose: { writes: true, agent: true },
    sprout: { writes: true, agent: true },
    heading: { writes: true, agent: true },
  },
};

export const GROUPS = Object.keys(VERBS) as Group[];

/** The selected agent identity belongs to the Pi session. */
export function forbiddenArg(args: readonly string[], agent: string): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--as" && args[i + 1] !== agent) return "--as";
    if (arg.startsWith("--as=") && arg.slice(5) !== agent) return arg;
  }
  return undefined;
}

/** All three store doctors can remove or rewrite records when --fix is supplied. */
export function ruleFor(group: Group, verb: string, args: readonly string[]): VerbRule | undefined {
  const verbs = VERBS[group];
  if (!Object.hasOwn(verbs, verb)) return undefined;
  if (group === "tickets" && verb === "update" && args.includes("--claim")) return { writes: true, asFlag: true };
  if (verb === "doctor" && args.includes("--fix")) return { writes: true, confirm: true };
  return verbs[verb];
}
