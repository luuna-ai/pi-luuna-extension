/**
 * Store guards. lu already ships the rules as hook handlers for Claude Code
 * (`lu tickets guard`, `lu memory hook`, `lu intent guard`); this module translates a Pi tool
 * call into that payload so the rules and their wording stay in lu, not here.
 */
import { runLu } from "./lu.ts";

const CLAUDE_NAMES: Record<string, string> = { write: "Write", edit: "Edit", read: "Read", bash: "Bash" };

export function hookPayload(toolName: string, input: Record<string, unknown>, cwd: string): string | undefined {
  const name = CLAUDE_NAMES[toolName];
  if (!name) return undefined;
  const toolInput =
    name === "Bash" ? { command: String(input.command ?? "") } : { file_path: String(input.path ?? "") };
  return JSON.stringify({ hook_event_name: "PreToolUse", tool_name: name, tool_input: toolInput, cwd });
}

interface HookOut {
  hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string; additionalContext?: string };
}

function parse(stdout: string): HookOut | undefined {
  const line = stdout.trim();
  if (!line) return undefined;
  try {
    return JSON.parse(line) as HookOut;
  } catch {
    return undefined;
  }
}

/** The first deny reason from lu's guards, or undefined to allow. Fails open like lu's hooks. */
export async function denyReason(bin: string, toolName: string, payload: string, cwd: string): Promise<string | undefined> {
  const guards: string[][] =
    toolName === "read" ? [] : toolName === "bash" ? [["memory", "hook"], ["intent", "guard"]] : [
      ["tickets", "guard"],
      ["memory", "hook"],
      ["intent", "guard"],
    ];
  const results = await Promise.all(guards.map((g) => runLu(bin, g, { cwd, stdin: payload, timeoutMs: 15_000 })));
  for (const r of results) {
    const out = parse(r.stdout)?.hookSpecificOutput;
    if (out?.permissionDecision === "deny") return out.permissionDecisionReason ?? "lu refused this edit";
  }
  return undefined;
}

/** Atlas records anchored to a file the agent is about to read (lu memory hook), if any. */
export async function memoryForRead(bin: string, payload: string, cwd: string): Promise<string | undefined> {
  const r = await runLu(bin, ["memory", "hook"], { cwd, stdin: payload, timeoutMs: 15_000 });
  return parse(r.stdout)?.hookSpecificOutput?.additionalContext || undefined;
}
