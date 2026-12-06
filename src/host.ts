/**
 * The contract between the extension entry point (extensions/luuna/index.ts) and the feature
 * modules that register their own commands (src/dashboard.ts, src/init.ts, src/workflow.ts).
 *
 * The entry point owns the lu binary, the handshake, project trust, the `lu prime` context section
 * and the footer; a feature module only sees this interface. Keep every member below stable:
 * implementations may add members, but feature modules depend on these names and meanings.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { LuResult } from "./lu.ts";
import type { Mode } from "./mode.ts";
import type { RuntimeClient } from "./runtime-client.ts";

export interface HostRunOptions {
  stdin?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LuunaHost {
  /** The lu binary when the handshake passed, otherwise undefined (see problem()). */
  bin(): string | undefined;
  /** Why lu is unavailable, in words for the user, when bin() is undefined. */
  problem(): string | undefined;
  /**
   * Why Luuna cannot act in this context right now (lu missing or too old, project not trusted),
   * or undefined when it can. Commands check this first and show the reason instead of acting.
   * Implementation: the project-trust check comes first (an untrusted project never runs lu, not
   * even the handshake), then lu, then an agent identity that is not agent:<name>.
   */
  blocked(ctx: ExtensionContext): string | undefined;
  /**
   * The repository root for this context: the git top level, or the folder itself outside git.
   * Implementation: src/workspace.ts; a linked worktree answers its own top level.
   */
  root(ctx: ExtensionContext): Promise<string>;
  /**
   * The Intent identity used for agent writes, e.g. "agent:pi".
   * Implementation: --lu-agent, then $LUUNA_ROOTS_AGENT, then $ROOTS_AGENT, then agent:pi; it throws
   * when that value is not agent:<name>, and blocked() reports the same problem first.
   */
  agentName(): string;
  /**
   * Run `lu <args>` at the repository root with the scrubbed environment and the agent identity.
   * Refuses (code 126, reason in stderr) when blocked(ctx) is set or when the words are a runtime
   * verb. It does not require the stores to exist, so /luuna-init can use it.
   * Implementation: the words go through the same local-verb probe as the lu_* tools (help pages
   * get no exemption), empty args or a leading flag are refused, and anything that may write is
   * queued behind the lu_* tools' writes to the same checkout.
   */
  run(ctx: ExtensionContext, args: readonly string[], opts?: HostRunOptions): Promise<LuResult>;
  /**
   * Reload the `lu prime` context section and redraw the footer, after anything that wrote.
   * Implementation: the section is reloaded from disk before every user turn anyway, so this
   * redraws the footer and the next turn picks up the new context.
   */
  refresh(ctx: ExtensionContext): Promise<void>;
  /**
   * "runtime" when this session drives the Luuna runtime (docs/runtime-mode.md), "local" otherwise.
   * Resolved in session_start from the `mode` setting and `lu health`. Optional so stand-in hosts stay valid.
   */
  mode?(): Mode;
  /** The runtime client, only in runtime mode in a trusted project; otherwise undefined. */
  runtime?(): RuntimeClient | undefined;
  /** Preflight warnings from the last session_start or refresh in runtime mode. */
  warnings?(): readonly string[];
}
