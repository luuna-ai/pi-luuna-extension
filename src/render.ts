/**
 * The extension's one visual language for humans (tool rows, the watcher widget, the footer, result
 * cards, notifications, /luuna-runs). Model-facing text is built elsewhere and never comes from here.
 *
 * Rules: no full UUID in human output (shortId / shortenIds), one icon and one color per state,
 * compact by default, every line truncated to the width the renderer is given.
 */
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { isExecutingState, isWaitingState, shortId } from "./run-states.ts";

export { shortId };

/** The part of Pi's theme the renderers use; tests pass plainTheme or a tagging fake. */
export interface Th {
  fg(color: string, text: string): string;
  bold(text: string): string;
}

export const plainTheme: Th = { fg: (_c, t) => t, bold: (t) => t };

export const ICON = {
  brand: "◆",
  success: "✓",
  failed: "✗",
  executing: "◐",
  waiting: "◌",
  pending: "·",
  cancelled: "⊘",
  warn: "⚠",
  bug: "🐞",
  sep: "›",
  dot: "·",
  pr: "⇡",
} as const;

export type Tone = "success" | "error" | "accent" | "muted" | "warning" | "dim";
export interface StateLook {
  icon: string;
  color: Tone;
  label: string;
}

const SUCCESS = /^(succeeded|success|completed|complete|done|published|merged|passed|approved|settled|valid|ok)$/i;
const CANCELLED = /^(cancelled|canceled|aborted|stopped|abandoned|superseded|expired|interrupted)$/i;
const FAILED = /fail|error|reject|blocked|invalid|timed_out/i;

/** Icon, color and a readable label ("plan_ready" -> "plan ready") for a run or check state. */
export function stateLook(state: string): StateLook {
  const label = state.replace(/_/g, " ");
  if (SUCCESS.test(state)) return { icon: ICON.success, color: "success", label };
  if (CANCELLED.test(state) || /blocked/i.test(state)) return { icon: ICON.cancelled, color: "warning", label };
  if (FAILED.test(state)) return { icon: ICON.failed, color: "error", label };
  if (isExecutingState(state)) return { icon: ICON.executing, color: "accent", label };
  if (isWaitingState(state)) return { icon: ICON.waiting, color: "muted", label };
  return { icon: ICON.pending, color: "dim", label };
}

/** What a waiting run waits for, in words a person acts on. */
export function waitingFor(state: string): string {
  const s = state.toLowerCase();
  if (s === "plan_ready") return "plan ready, needs approval";
  if (s === "approved") return "approved, waiting to start";
  if (s === "reviewed") return "reviewed, ready to publish";
  if (s === "testing_blocked") return "checks blocked, needs a fix";
  if (s === "discovered") return "discovered, needs a plan";
  if (/policy_refused/.test(s)) return "policy refused, needs a person";
  if (/approval|awaiting/.test(s)) return "needs approval";
  if (/paused/.test(s)) return "paused";
  return s.replace(/_/g, " ");
}

const UUID = /\b(?:([a-z][a-z_]*)-)?([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SHA = /\bsha256:([0-9a-f]{8})[0-9a-f]{56}\b/gi;

/** Replace every full UUID ("ticket-a1036a1b-…") by its 8-character short id, and sha256 hashes by 8 hex. */
export function shortenIds(text: string): string {
  return text.replace(UUID, (_m, _kind, head: string) => head).replace(SHA, (_m, head: string) => head);
}

/** Age of an ISO time or epoch ms relative to now: "now", 45s, 12m, 3h, 2d. */
export function relTime(at: string | number | undefined, now: number): string {
  const t = typeof at === "number" ? at : Date.parse(at ?? "");
  if (!Number.isFinite(t)) return "";
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 5) return "now";
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m`;
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h`;
  return `${Math.floor(sec / 86_400)}d`;
}

export function duration(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return "";
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m${sec % 60 ? `${String(sec % 60).padStart(2, "0")}s` : ""}`;
  return `${Math.floor(sec / 3600)}h${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;
}

export const money = (usd: number | undefined) => (usd === undefined || !Number.isFinite(usd) ? "" : `$${usd.toFixed(2)}`);

/** Cut to n visible characters with an ellipsis (plain text). */
export function clip(text: string, n: number): string {
  if (n <= 0) return "";
  return [...text].length <= n ? text : `${[...text].slice(0, Math.max(0, n - 1)).join("")}…`;
}

/** Word-wrap plain text to width; long runtime messages become short lines, never a paragraph wall. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(10, width);
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= w) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
      while (line.length > w) {
        out.push(line.slice(0, w));
        line = line.slice(w);
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** Split a long message into sentences/clauses as bullet lines ("• ..."), at most max of them. */
export function bullets(text: string, max = 4, width = 100): string[] {
  const parts = shortenIds(text)
    .split(/(?<=[.;])\s+|\n+/)
    .map((p) => p.trim().replace(/[.;]$/, ""))
    .filter(Boolean);
  const out = parts.slice(0, max).map((p) => `• ${clip(p, width)}`);
  if (parts.length > max) out.push(`… ${parts.length - max} more`);
  return out;
}

export type PhaseState = "pending" | "active" | "done" | "failed";
const PHASE_MARK: Record<PhaseState, [string, Tone]> = {
  pending: [ICON.pending, "dim"],
  active: [ICON.executing, "accent"],
  done: [ICON.success, "success"],
  failed: [ICON.failed, "error"],
};

/** "scout ✓ › plan ✓ › implement ◐ › validate · ..." (repair shown only when it ran). */
export function phaseBar(phases: Record<string, PhaseState>, th: Th): string {
  const sep = th.fg("dim", ` ${ICON.sep} `);
  return Object.entries(phases)
    .filter(([p, s]) => p !== "repair" || s !== "pending")
    .map(([p, s]) => {
      const [mark, color] = PHASE_MARK[s];
      return `${th.fg(s === "pending" ? "dim" : "text", p)} ${th.fg(color, mark)}`;
    })
    .join(sep);
}

/** "◐ executing" in the state's color. */
export function badge(state: string, th: Th): string {
  const l = stateLook(state);
  return th.fg(l.color, `${l.icon} ${l.label}`);
}

/** A failure card: a short headline, a dimmed why, and the command that fixes it. */
export function failureLines(f: { headline: string; why?: string; fix?: string }, th: Th, width = 100): string[] {
  const out = [th.fg("error", `${ICON.failed} `) + th.bold(clip(shortenIds(f.headline), width))];
  if (f.why) for (const l of bullets(f.why, 3, width - 4)) out.push(`  ${th.fg("dim", l)}`);
  if (f.fix) out.push(`  ${th.fg("muted", "fix:")} ${th.fg("accent", clip(shortenIds(f.fix), width - 7))}`);
  return out;
}

/** Aligned columns: each row is cells; widths are the longest visible cell per column. */
export function columns(rows: string[][], gap = 2): string[] {
  const widths: number[] = [];
  for (const r of rows) r.forEach((c, i) => (widths[i] = Math.max(widths[i] ?? 0, visibleWidth(c))));
  return rows.map((row) => {
    const r = [...row];
    while (r.length && visibleWidth(r[r.length - 1]!) === 0) r.pop();
    return r
      .map((c, i) => (i === r.length - 1 ? c : c + " ".repeat(Math.max(0, widths[i]! - visibleWidth(c)) + gap)))
      .join("")
      .trimEnd();
  });
}

/** A Pi component that shows prepared lines, each truncated to the render width. */
export class Lines {
  private lines: string[];
  constructor(lines: string[]) {
    this.lines = lines;
  }
  render(width: number): string[] {
    return this.lines.map((l) => truncateToWidth(l, Math.max(1, width)));
  }
  invalidate(): void {}
}

/** "━━━━━━━━────── 4/6": filled in accent, empty dim. */
export function progressBar(done: number, total: number, th: Th, width = 16): string {
  const n = total > 0 ? Math.round((Math.min(done, total) / total) * width) : 0;
  return `${th.fg("accent", "━".repeat(n))}${th.fg("dim", "─".repeat(width - n))} ${th.fg("muted", `${done}/${total}`)}`;
}

/** Tree rows: "├─ row" ... "└─ row". */
export function tree(rows: string[], th: Th): string[] {
  return rows.map((r, i) => `${th.fg("dim", i === rows.length - 1 ? "└─" : "├─")} ${r}`);
}

/** A section divider inside a card body: "├─ Checks ───┤" in a frame, "── Checks" without one. */
export const SECTION = "\u0001section:";
export const section = (name: string) => `${SECTION}${name}`;

/** A result card: the head goes in the top edge, the foot (tally, duration, next command) in the bottom edge. */
export interface Card {
  head: string;
  body: string[];
  foot?: string;
  /** "error" turns the border red; otherwise it is borderMuted. */
  tone?: "error" | "normal";
  /** A one-liner without a frame (dogfood, short answers). */
  bare?: boolean;
}

/** Plain lines for a card: the non-TUI fallback, narrow terminals, tests. */
export function cardText(card: Card, th: Th = plainTheme): string[] {
  const body = card.body.map((l) => (l.startsWith(SECTION) ? th.fg("muted", `── ${l.slice(SECTION.length)}`) : l));
  return [card.head, ...body.map((l) => `  ${l}`), ...(card.foot ? [`  ${th.fg("dim", card.foot)}`] : [])];
}

/**
 * The rounded frame (tool renderShell "self"):
 *   ╭─ ✓ run 7ab93004 succeeded · 12m34s ──────╮
 *   │ ├─ ✓ scout                                │
 *   ╰─ 6/6 phases · lu run audit 7ab93004 ─────╯
 * Under 30 columns, or for a bare card, it falls back to cardText.
 */
export class Frame {
  private card: Card;
  private th: Th;
  constructor(card: Card, th: Th) {
    this.card = card;
    this.th = th;
  }
  render(width: number): string[] {
    const { card, th } = this;
    if (card.bare || width < 30) return cardText(card, th).map((l) => truncateToWidth(l, Math.max(1, width)));
    const b = (x: string) => th.fg(card.tone === "error" ? "error" : "borderMuted", x);
    const inner = width - 4;
    const edge = (left: string, right: string, label: string | undefined) => {
      const text = label ? truncateToWidth(` ${label} `, width - 5, "…") : "";
      return b(`${left}─`) + text + b(`${"─".repeat(Math.max(0, width - 3 - visibleWidth(text)))}${right}`);
    };
    const out = [edge("╭", "╮", card.head)];
    for (const l of card.body) {
      if (l.startsWith(SECTION)) {
        out.push(edge("├", "┤", th.fg("muted", l.slice(SECTION.length))));
        continue;
      }
      const cell = truncateToWidth(l, inner, "…");
      out.push(`${b("│")} ${cell}${" ".repeat(Math.max(0, inner - visibleWidth(cell)))} ${b("│")}`);
    }
    out.push(edge("╰", "╯", card.foot ? th.fg("dim", card.foot) : undefined));
    return out;
  }
  invalidate(): void {}
}
