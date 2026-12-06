/**
 * Argument defaults and run-kind checks for lu_runtime (live trial round 4: dogfood 0c0e, 1b33, 2489).
 *
 * - `baseline`, `baselines`, `approval-policy` and `project` with no project default to this
 *   checkout's runtime project (resolveProjectId). `baseline` also needs a repository: the project's
 *   single repository (`project <id> --json` -> repositories[0].repository_id); with several, the
 *   agent is told which ones exist.
 * - `publication`, `run candidate` and `run diff` apply to workflow runs only; a scouting-,
 *   exploration- or baseline- id is refused here with the verb that fits.
 */
import { parseRuntimeArgs, positionals, type RuntimeClient } from "./runtime-client.ts";
import { resolveProjectId } from "./runtime-watch.ts";

/** Insert words right after the existing positional words, keeping flags (and their values) in place. */
export function insertPositionals(args: string[], words: string[]): string[] {
  const count = positionals(args).length;
  if (!count) return [...words, ...args];
  // The real parser, so a flag's value is never taken for a positional.
  for (let i = 0; i < args.length; i++) {
    if (positionals(args.slice(0, i + 1)).length === count) return [...args.slice(0, i + 1), ...words, ...args.slice(i + 1)];
  }
  return [...args, ...words];
}

/** Repository ids of a project (`lu project <id> --json` -> repositories[].repository_id). */
export async function projectRepositories(client: Pick<RuntimeClient, "run">, project: string, signal?: AbortSignal): Promise<string[] | undefined> {
  const r = await client.run(["project", project, "--json"], { signal, timeoutMs: 15_000 }).catch(() => undefined);
  if (!r?.ok) return undefined;
  const repos: unknown[] = Array.isArray((r.json as any)?.repositories) ? (r.json as any).repositories : [];
  return repos.map((x: any) => (typeof x?.repository_id === "string" ? x.repository_id : undefined)).filter((x): x is string => !!x);
}

const PROJECT_VERBS = new Set(["baseline", "baselines", "approval-policy", "project"]);

/** Args with the defaults filled in, or why they could not be (a message for the model). */
export async function withDefaults(
  args: string[],
  client: Pick<RuntimeClient, "run">,
  cwd: string,
  signal?: AbortSignal,
): Promise<{ args: string[]; note?: string } | { error: string }> {
  const { verb, rest } = parseRuntimeArgs(args);
  const v = verb.join(" ");
  if (!PROJECT_VERBS.has(v)) return { args };
  const fill: string[] = [];
  let project: string | undefined = rest[0];
  if (!project) {
    project = await resolveProjectId(client, cwd, signal);
    if (!project) {
      return { error: `lu ${v} needs a project, and this checkout is not a registered runtime project. List them with lu_runtime {args:["projects"]}, then lu_runtime {args:["${v}","<project>"${v === "baseline" ? ',"<repository>"' : ""}]}.` };
    }
    fill.push(project);
  }
  if (v === "baseline" && rest.length < 2) {
    const repos = await projectRepositories(client, project, signal);
    if (!repos?.length) return { error: `lu baseline needs a repository and \`lu project ${project} --json\` listed none. Check lu_runtime {args:["project","${project}"]}.` };
    if (repos.length > 1) {
      return { error: `Project ${project} has ${repos.length} repositories: ${repos.join(", ")}. Baseline each one: lu_runtime {args:["baseline","${project}","<repository>"]}.` };
    }
    fill.push(repos[0]!);
  }
  if (!fill.length) return { args };
  return { args: insertPositionals(args, fill), note: `Defaulted to ${fill.join(" ")} (this checkout's runtime project${fill.length > 1 ? " and its repository" : ""}).` };
}

const WORKFLOW_ONLY = new Set(["publication", "run candidate", "run diff", "publish"]);
const KIND_HINT: Record<string, string> = {
  scouting: "see `scouting <id>` (its plan) and `run events <id>`",
  exploration: "see `run show <id>` and `run events <id>`",
  baseline: "see `baselines <project>`",
};

/** Refusal for a workflow-only verb on a run of another kind, judged by the id's "<kind>-" prefix. */
export function runKindProblem(args: string[]): string | undefined {
  const { verb, rest } = parseRuntimeArgs(args);
  const v = verb.join(" ");
  if (!WORKFLOW_ONLY.has(v) || !rest[0]) return undefined;
  const kind = /^(scouting|exploration|baseline)-/.exec(rest[0])?.[1];
  if (!kind) return undefined;
  return `${v} applies to workflow runs; ${rest[0]} is a ${kind} run, ${KIND_HINT[kind]}. A workflow run id starts with "workflow-" (lu_runtime {args:["run","list"]}).`;
}
