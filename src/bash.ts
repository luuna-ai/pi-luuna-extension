/**
 * Finding `lu` calls inside a bash command, so runtime verbs typed into bash can be refused.
 *
 * Without the runtime's address, a runtime verb such as `lu plan list` mints a token and starts
 * the Luuna runtime in the background. This extension promises no runtime, so it refuses those.
 * It is a guard against mistakes, not a sandbox.
 *
 * What it sees. The command is lexed the way a POSIX shell reads it: quotes (with `$'...'`
 * escapes), backslashes, comments, redirections, here-documents, arithmetic and case patterns,
 * with `;`, `&`, `|`, newlines and parentheses ending a command. Each command is read past
 * variable assignments, reserved words (`if`, `then`, `do`, `!`, `{`, `function f`, `coproc` ...)
 * and prefix commands with their options (sudo, doas, env, exec, command, builtin, time, nohup,
 * timeout, nice, ionice, stdbuf, caffeinate, setsid, chronic, unbuffer, busybox); then a `lu`,
 * `luuna` or `luuna-tui` at any path, however quoted, is a call. It also follows what runs other
 * commands: `$( )`, backticks and `<( )` anywhere outside single quotes (arithmetic is not a
 * command, but substitutions inside it are); `sh`/`bash`/`zsh`/... `-c` strings (`-lc`, `-ec`,
 * `--command`); `su -c`; `runuser`, `flock` and `script` with a command or `-c` string; the
 * script a shell or `source` reads from stdin (here-documents, here-strings, or echo, printf or
 * cat piped in), `/dev/stdin` or `<( )`; `eval`; `watch`; `xargs`; and `find -exec`, `-execdir`,
 * `-ok` and `-okdir`.
 *
 * Output used as code. When a substitution's output becomes a command name, a `-c`, eval or
 * watch string, or a script a shell reads, that output cannot be known here, so it counts as a
 * call (with no verb) if lu appears in the substitution as an argument or as input:
 * `$(which lu) plan list`, `eval "$(echo 'lu plan list')"`, `bash <(cat <<'EOF' ...)`. A command
 * whose stdout is redirected prints nothing, so `if $(command -v lu >/dev/null); then` is not one.
 *
 * Limits. Strings are followed MAX_DEPTH levels deep, substitutions and `${ }` MAX_NEST deep, and
 * one check takes at most BUDGET steps, so a huge or hostile command cannot stall or crash Pi.
 * Past any limit, or if parsing fails, the command counts as a call if any word names lu. A
 * mention that is only an argument (`echo lu`, `grep lu file`, `git commit -m "lu plan list"`, a
 * here-document written to a file) is not a call.
 *
 * What it cannot see: a variable holding the name or the command (`$LU plan list`,
 * `${LU:-lu} plan list`, `c="lu plan list"; $c`); a name built at run time
 * (`$(printf '\x6cu') plan list`); commands in a script file (`bash run.sh`, `source x.sh`,
 * `make`, `npm run`); aliases, and functions defined by an earlier command; other interpreters
 * (`python -c`, `node -e`, `perl -e`); `env -S` strings; text piped into a shell from anything
 * but echo, printf or cat; and command runners not named above (`parallel`, `tmux`, `screen`,
 * `ssh`, `npx`).
 */

const NAMES = new Set(["lu", "luuna", "luuna-tui"]);
const SHELLS = new Set(["ash", "bash", "dash", "fish", "ksh", "mksh", "sh", "yash", "zsh"]);
const RESERVED = new Set(["!", "{", "if", "then", "else", "elif", "do", "while", "until"]);
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const STDIN_FILES = new Set(["/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
const REDIRECT = /&>>?|<<<|<<-|<<|<>|<&|>>|>&|>\||<|>/y;
/** Runs of characters with no meaning to the lexer: bare, in double quotes, in a here-document
 * body, and inside `${ }`. */
const PLAIN = /[^\s;&|()<>'"\\$`]+/y;
const PLAIN_QUOTED = /[^"\\$`]+/y;
const PLAIN_BODY = /[^\\$`]+/y;
const PLAIN_PARAM = /[^}'"\\$`]+/y;
/** The fallback: a word that names lu anywhere in the text. */
const MENTION = /(?:^|[\s;&|()<>`'"\/=])(?:lu|luuna|luuna-tui)(?=$|[\s;&|()<>`'"])/;
/** How deep `-c`, eval, watch and fed strings are parsed before the fallback applies. */
const MAX_DEPTH = 3;
/** How deep `$( )`, backticks, `${ }` and arithmetic may nest before the fallback applies. */
const MAX_NEST = 32;
/** Lexer and parser steps for one check (a step is a character run, a word or a line). */
const BUDGET = 2_000_000;

/** A command's options: short ones that take an argument (next word or attached), GNU ones whose
 * argument can only be attached, long ones that take the next word, short ones that mean no
 * command runs, and positional operands before the command. */
interface Spec { args?: string; optional?: string; long?: readonly string[]; stop?: string; operands?: number }

const PREFIXES = new Map<string, Spec>([
  ["sudo", { args: "CDgprtTUu", stop: "eKlvV", long: ["chdir", "close-from", "group", "host", "other-user", "prompt", "role", "type", "user"] }],
  ["doas", { args: "Cu", stop: "L" }],
  ["env", { args: "CLPSUu", long: ["chdir", "split-string", "unset"] }],
  ["exec", { args: "a" }],
  ["command", { stop: "vV" }],
  ["builtin", {}],
  ["busybox", {}],
  ["time", { args: "fo", long: ["format", "output"] }],
  ["nohup", {}],
  ["timeout", { args: "ks", long: ["kill-after", "signal"], operands: 1 }],
  ["gtimeout", { args: "ks", long: ["kill-after", "signal"], operands: 1 }],
  ["nice", { args: "n", long: ["adjustment"] }],
  ["ionice", { args: "cnpPu", long: ["class", "classdata", "pgid", "pid", "uid"] }],
  ["stdbuf", { args: "eio", long: ["error", "input", "output"] }],
  ["gstdbuf", { args: "eio", long: ["error", "input", "output"] }],
  ["caffeinate", { args: "tw" }],
  ["setsid", {}],
  ["chronic", {}],
  ["unbuffer", {}],
]);
const XARGS: Spec = { args: "aEdIJLnPRsS", optional: "eil", long: ["arg-file", "delimiter", "max-args", "max-chars", "max-procs", "process-slot-var"] };
const WATCH: Spec = { args: "n", optional: "d", long: ["interval"] };
const FLOCK: Spec = { args: "cEw", long: ["command", "conflict-exit-code", "timeout", "wait"] };
const RUNUSER: Spec = { args: "cgGsuw", long: ["command", "group", "shell", "supp-group", "user", "whitelist-environment"] };
const SCRIPT: Spec = { args: "BcEFImOoTt", long: ["command", "echo", "log-in", "log-io", "log-out", "log-timing", "logging-format", "output-limit"] };

/** A shell word with quotes removed; `lu` is set when a substitution in it names lu as an
 * argument or as input (`$(which lu)`), so its output may be lu. */
interface Word { text: string; quoted: boolean; lu: boolean }
/** A simple command, the text its stdin receives from here-documents and here-strings, whether
 * a pipe feeds it from the command before it, and whether its stdout is redirected. */
interface Command { words: Word[]; stdin: string[]; piped: boolean; quiet: boolean }
interface Heredoc { cmd: Command; delim: string; expand: boolean; tabs: boolean }
interface Budget { left: number }

/** Words after `lu`/`luuna` in each command that runs one, however it is wrapped (see above). */
export function luCalls(command: string): string[][] {
  const calls: string[][] = [];
  try {
    new Scan(command, 0, calls, 0, { left: BUDGET }).script(false);
  } catch {
    // Over a limit, or a parser bug: fail towards blocking.
    if (MENTION.test(command)) calls.push([]);
  }
  // A string parsed again (`bash -c "$(lu x)"`) can report the same call twice.
  const seen = new Set<string>();
  return calls.filter(call => {
    const key = JSON.stringify(call);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

const word = (): Word => ({ text: "", quoted: false, lu: false });
const newCommand = (piped: boolean): Command => ({ words: [], stdin: [], piped, quiet: false });
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const texts = (words: readonly Word[], from: number, to: number) => words.slice(from, to).map(w => w.text);
const flagged = (words: readonly Word[], from: number, to: number) => words.slice(from, to).some(w => w.lu);

class Scan {
  i = 0;
  /** `${ }` and arithmetic nesting inside this scan, which counts towards MAX_NEST. */
  private level = 0;
  readonly src: string;
  readonly depth: number;
  readonly calls: string[][];
  readonly nest: number;
  readonly budget: Budget;

  constructor(src: string, depth: number, calls: string[][], nest: number, budget: Budget) {
    if (nest > MAX_NEST) throw new Error("substitutions nest too deeply");
    this.src = src;
    this.depth = depth;
    this.calls = calls;
    this.nest = nest;
    this.budget = budget;
  }

  private spend(): void {
    if (--this.budget.left < 0) throw new Error("command too large to check");
  }

  private enter(): void {
    if (this.nest + ++this.level > MAX_NEST) throw new Error("substitutions nest too deeply");
  }

  private child(src: string): Scan {
    return new Scan(src, this.depth, this.calls, this.nest + this.level + 1, this.budget);
  }

  /** Lex and check commands to the end, or to an unmatched `)` when `inParen`. Returns whether
   * lu appears as an argument or input of a command whose output is not redirected. */
  script(inParen: boolean): boolean {
    const s = this.src;
    let line: Command[] = [];
    let cmd = newCommand(false);
    let current: Word | undefined;
    let target: "file" | "string" | "heredoc" | "heredoc-" | undefined;
    let heredocs: Heredoc[] = [];
    let lead = true; // no word but reserved words yet in this command
    let parens = 0;
    let cases = 0; // open `case ... esac`, whose patterns end in `)`
    let mentions = false;

    const endWord = () => {
      const w = current;
      current = undefined;
      if (!w) return;
      if (target === "string") cmd.stdin.push(w.text);
      else if (target === "heredoc" || target === "heredoc-") {
        heredocs.push({ cmd, delim: w.text, expand: !w.quoted, tabs: target === "heredoc-" });
      } else if (!target) {
        if (lead && !w.quoted && w.text === "case") cases++;
        else if (lead && !w.quoted && w.text === "esac" && cases) cases--;
        if (!RESERVED.has(w.text)) lead = false;
        cmd.words.push(w);
      }
      target = undefined;
    };
    const endCommand = (piped: boolean) => {
      endWord();
      target = undefined;
      if (cmd.words.length || cmd.stdin.length) line.push(cmd);
      cmd = newCommand(piped);
      lead = true;
    };
    // Commands are checked a line at a time, once the line's here-document bodies are read.
    const endLine = (bodies: boolean) => {
      endCommand(false);
      if (bodies) for (const h of heredocs) this.heredoc(h);
      heredocs = [];
      line.forEach((c, k) => {
        if (!c.quiet && (c.words.some((w, n) => n > 0 && (w.lu || MENTION.test(w.text))) || c.stdin.some(t => MENTION.test(t)))) {
          mentions = true;
        }
        this.analyze(c.words, 0, c.words.length, c.stdin, c.piped ? line[k - 1] : undefined);
      });
      line = [];
    };

    while (this.i < s.length) {
      this.spend();
      const c = s[this.i]!;
      const next = s[this.i + 1];
      if (c === " " || c === "\t" || c === "\r") {
        endWord();
        this.i++;
      } else if (c === "\n") {
        this.i++;
        endLine(true);
      } else if (c === "#" && !current) {
        const nl = s.indexOf("\n", this.i);
        this.i = nl < 0 ? s.length : nl;
      } else if (c === "\\" && next === "\n") {
        this.i += 2;
      } else if (c === ";" || c === "|" || (c === "&" && next !== ">")) {
        const pipe = c === "|" && next !== "|";
        this.i += c === "|" && (next === "|" || next === "&") ? 2 : 1;
        endCommand(pipe);
      } else if (c === "(" && next === "(" && !current && this.arith(this.i + 2)) {
        endCommand(false); // `(( ... ))` is arithmetic, not a command
      } else if (c === "(") {
        endCommand(false);
        parens++;
        this.i++;
      } else if (c === ")") {
        endWord();
        this.i++;
        if (parens > 0) parens--;
        else if (!cases && inParen) {
          endLine(false);
          return mentions;
        }
        endCommand(false);
      } else if ((c === "<" || c === ">") && next === "(") {
        // Process substitution: runs its commands like `$( )`.
        current ??= word();
        const from = this.i;
        this.i += 2;
        if (this.nested()) current.lu = true;
        current.text += s.slice(from, this.i);
      } else if (c === "<" || c === ">" || c === "&") {
        // A file descriptor number before the operator is part of it, not a word.
        let fd = "";
        if (current && !current.quoted && /^\d+$/.test(current.text)) {
          fd = current.text;
          current = undefined;
        } else endWord();
        REDIRECT.lastIndex = this.i;
        const op = REDIRECT.exec(s)?.[0] ?? c;
        this.i += op.length;
        if (op.startsWith("&>") || (op[0] === ">" && (fd === "" || fd === "1"))) cmd.quiet = true;
        target = op === "<<<" ? "string" : op === "<<" ? "heredoc" : op === "<<-" ? "heredoc-" : "file";
      } else {
        current ??= word();
        this.part(current);
      }
    }
    endLine(false);
    return mentions;
  }

  /** One piece of a word outside quotes. */
  private part(w: Word): void {
    const s = this.src;
    const c = s[this.i]!;
    const next = s[this.i + 1];
    if (c === "\\") {
      w.quoted = true; // `<<\EOF` is a quoted delimiter
      w.text += next ?? "";
      this.i += 2;
    } else if (c === "'") {
      const end = s.indexOf("'", this.i + 1);
      const stop = end < 0 ? s.length : end;
      w.quoted = true;
      w.text += s.slice(this.i + 1, stop);
      this.i = stop + 1;
    } else if (c === '"' || (c === "$" && next === '"')) {
      w.quoted = true;
      this.i += c === "$" ? 2 : 1;
      this.expand(w, '"');
    } else if (c === "$" && next === "'") {
      w.quoted = true;
      this.i += 2;
      while (this.i < s.length && s[this.i] !== "'") {
        this.spend();
        if (s[this.i] === "\\" && this.i + 1 < s.length) {
          const [text, end] = ansiEscape(s, this.i + 1);
          w.text += text;
          this.i = end;
        } else w.text += s[this.i++];
      }
      this.i++;
    } else if (!this.special(w)) {
      PLAIN.lastIndex = this.i;
      const run = PLAIN.exec(s)?.[0] ?? c;
      w.text += run;
      this.i += run.length;
    }
  }

  /** Inside double quotes (up to `end`), or a whole here-document body (no `end`). */
  private expand(w: Word, end?: string): void {
    const s = this.src;
    const plain = end === undefined ? PLAIN_BODY : PLAIN_QUOTED;
    while (this.i < s.length) {
      this.spend();
      const c = s[this.i]!;
      const next = s[this.i + 1];
      if (c === end) {
        this.i++;
        return;
      }
      if (c === "\\" && next !== undefined && "$`\"\\\n".includes(next)) {
        if (next !== "\n") w.text += next;
        this.i += 2;
      } else if (!this.special(w)) {
        plain.lastIndex = this.i;
        const run = plain.exec(s)?.[0] ?? c;
        w.text += run;
        this.i += run.length;
      }
    }
  }

  /** `$( )`, `$(( ))`, backticks and `${ }`, which expand both bare and inside double quotes.
   * Their raw text joins the word; calls inside them are recorded. */
  private special(w: Word): boolean {
    const s = this.src;
    const from = this.i;
    if (s.startsWith("$((", from)) {
      // Arithmetic, unless a lone `)` shows it is `$( (subshell) ... )`.
      if (!this.arith(from + 3)) {
        this.i = from + 2;
        if (this.nested()) w.lu = true;
      }
    } else if (s.startsWith("$(", from)) {
      this.i += 2;
      if (this.nested()) w.lu = true;
    } else if (s[from] === "`") {
      let j = from + 1;
      let body = "";
      while (j < s.length && s[j] !== "`") {
        this.spend();
        if (s[j] === "\\" && j + 1 < s.length && "$`\\".includes(s[j + 1]!)) {
          body += s[j + 1];
          j += 2;
        } else body += s[j++];
      }
      this.i = Math.min(j + 1, s.length);
      if (this.child(body).script(false)) w.lu = true;
    } else if (s.startsWith("${", from)) {
      this.i += 2;
      this.param(w);
    } else return false;
    w.text += s.slice(from, this.i);
    return true;
  }

  /** A `${ }` body, to the first `}` outside quotes. `${x:-$(cmd)}` runs cmd. */
  private param(w: Word): void {
    const s = this.src;
    const inner = word();
    this.enter();
    try {
      while (this.i < s.length) {
        this.spend();
        const c = s[this.i]!;
        if (c === "}") {
          this.i++;
          break;
        }
        if (c === "\\") this.i += 2;
        else if (c === "'") {
          const end = s.indexOf("'", this.i + 1);
          this.i = end < 0 ? s.length : end + 1;
        } else if (c === '"') {
          this.i++;
          this.expand(inner, '"');
        } else if (!this.special(inner)) {
          PLAIN_PARAM.lastIndex = this.i;
          this.i += PLAIN_PARAM.exec(s)?.[0].length ?? 1;
        }
      }
    } finally {
      this.level--;
    }
    if (inner.lu) w.lu = true;
  }

  /** Arithmetic from `start`, just after `((` or `$((`, to its `))`: substitutions in it run, the
   * rest is not a command. False, with nothing moved, when a lone `)` shows it is a subshell. */
  private arith(start: number): boolean {
    const s = this.src;
    const from = this.i;
    const scratch = word();
    let parens = 0;
    this.enter();
    this.i = start;
    try {
      while (this.i < s.length) {
        this.spend();
        const c = s[this.i]!;
        if (c === "(") {
          parens++;
          this.i++;
        } else if (c === ")") {
          if (parens > 0) {
            parens--;
            this.i++;
          } else if (s[this.i + 1] === ")") {
            this.i += 2;
            return true;
          } else {
            this.i = from;
            return false;
          }
        } else if (c === "\\") this.i += 2;
        else if (!this.special(scratch)) this.i++;
      }
      return true;
    } finally {
      this.level--;
    }
  }

  /** The script of a `$(` or `<(` that starts at `this.i`, up to its `)`. */
  private nested(): boolean {
    const child = this.child(this.src);
    child.i = this.i;
    const mentions = child.script(true);
    this.i = child.i;
    return mentions;
  }

  /** Read a here-document body, which starts at `this.i`, the line after its operator. */
  private heredoc(h: Heredoc): void {
    const s = this.src;
    const lines: string[] = [];
    while (this.i < s.length) {
      this.spend();
      let nl = s.indexOf("\n", this.i);
      if (nl < 0) nl = s.length;
      const text = s.slice(this.i, nl);
      this.i = Math.min(nl + 1, s.length);
      if ((h.tabs ? text.replace(/^\t+/, "") : text) === h.delim) break;
      lines.push(text);
    }
    const body = lines.join("\n");
    // An unquoted delimiter expands the body, running its substitutions whatever reads it.
    if (h.expand) this.child(body).expand(word());
    h.cmd.stdin.push(body);
  }

  /** A command string run by a shell, eval, watch, su, flock or script, parsed again MAX_DEPTH
   * levels deep. `output` marks a string holding a substitution whose output may be lu. */
  private run(text: string, output = false): void {
    if (output) this.calls.push([]);
    if (this.depth >= MAX_DEPTH) {
      if (MENTION.test(text)) this.calls.push([]);
    } else new Scan(text, this.depth + 1, this.calls, this.nest + this.level, this.budget).script(false);
  }

  /** Check the command in words[from, to). Wrappers that run a command from their own arguments
   * (xargs, flock, script, runuser) loop here rather than recurse. */
  private analyze(words: readonly Word[], from: number, to: number, stdin: readonly string[] = [], fed?: Command): void {
    for (;;) {
      this.spend();
      const at = this.commandStart(words, from, to);
      if (at < 0 || at >= to) return;
      const head = words[at]!;
      const name = basename(head.text);
      const args = at + 1;
      if (NAMES.has(name) || head.lu) {
        this.calls.push(texts(words, args, to));
        return;
      }
      switch (name) {
        case "xargs":
        case "gxargs":
          from = this.skipOptions(words, args, to, XARGS);
          break;
        case "flock":
        case "script": {
          const operand = this.skipOptions(words, args, to, name === "flock" ? FLOCK : SCRIPT);
          const string = dashC(words, args, Math.min(to, operand + 2), to);
          if (string) return this.run(string.text, string.lu);
          from = operand + 1;
          break;
        }
        case "eval": {
          const start = words[args]?.text === "--" ? args + 1 : args;
          return this.run(texts(words, start, to).join(" "), flagged(words, start, to));
        }
        case "watch": {
          const start = this.skipOptions(words, args, to, WATCH);
          return this.run(texts(words, start, to).join(" "), flagged(words, start, to));
        }
        case "su": {
          const string = dashC(words, args, to, to);
          if (string) this.run(string.text, string.lu);
          return;
        }
        case "runuser": {
          // `runuser -c string user`, or `runuser -u user [--] command`.
          const string = dashC(words, args, to, to);
          if (string) return this.run(string.text, string.lu);
          from = this.skipOptions(words, args, to, RUNUSER);
          break;
        }
        case "source":
        case ".":
          if (args < to) this.scriptFile(words[args]!, stdin, fed);
          return;
        case "find":
        case "gfind":
          return this.find(words, args, to);
        default:
          if (SHELLS.has(name)) this.shell(words, args, to, stdin, fed);
          return;
      }
      stdin = [];
      fed = undefined;
    }
  }

  /** A shell's arguments: a `-c` string, or the script it reads from stdin or a file argument. */
  private shell(words: readonly Word[], from: number, to: number, stdin: readonly string[], fed?: Command): void {
    let i = from;
    let command = false;
    let input = false;
    for (; i < to; i++) {
      this.spend();
      const w = words[i]!;
      const t = w.text;
      if (t === "-" || t === "--") {
        i++;
        break;
      }
      if (!/^[-+]./.test(t)) break;
      if (t === "--command") return i + 1 < to ? this.run(words[i + 1]!.text, words[i + 1]!.lu) : undefined;
      if (t.startsWith("--command=")) return this.run(t.slice("--command=".length), w.lu);
      if (t.startsWith("--")) {
        if (t === "--rcfile" || t === "--init-file") i++;
        continue;
      }
      if (t[0] === "-" && t.includes("c")) command = true;
      if (t[0] === "-" && t.includes("s")) input = true;
      i += t.slice(1).replace(/[^oO]/g, "").length; // -o option, -O shopt_option
    }
    if (command) return i < to ? this.run(words[i]!.text, words[i]!.lu) : undefined;
    if (i < to && !input) return this.scriptFile(words[i]!, stdin, fed);
    this.stdinScript(stdin, fed);
  }

  /** A script named by a file argument: stdin, or a process substitution whose output may be lu.
   * Any other file is not read. */
  private scriptFile(file: Word, stdin: readonly string[], fed?: Command): void {
    if (STDIN_FILES.has(file.text)) this.stdinScript(stdin, fed);
    else if (file.lu) this.calls.push([]);
  }

  /** A script read from stdin: here-documents, here-strings, or what echo, printf or cat pipe in. */
  private stdinScript(stdin: readonly string[], fed?: Command): void {
    for (const text of stdin) this.run(text);
    const piped = fed && this.printed(fed);
    if (piped) this.run(piped);
  }

  /** What `echo`, `printf` or a stdin-only `cat` writes to the pipe, when that can be read. */
  private printed(cmd: Command): string | undefined {
    const at = this.commandStart(cmd.words, 0, cmd.words.length);
    const head = at < 0 ? undefined : cmd.words[at];
    if (!head) return undefined;
    const args = texts(cmd.words, at + 1, cmd.words.length);
    switch (basename(head.text)) {
      case "echo": {
        let k = 0;
        while (k < args.length && /^-[neE]+$/.test(args[k]!)) k++;
        return args.slice(k).join(" ");
      }
      case "printf":
        return args.join(" ").replace(/\\n/g, "\n");
      case "cat":
        return args.every(a => a.startsWith("-")) ? cmd.stdin.join("\n") : undefined;
      default:
        return undefined;
    }
  }

  /** `find ... -exec cmd args ;` (or `{} +`), and -execdir, -ok and -okdir. */
  private find(words: readonly Word[], from: number, to: number): void {
    for (let k = from; k < to; k++) {
      this.spend();
      if (!FIND_EXEC.has(words[k]!.text)) continue;
      let end = k + 1;
      while (end < to && words[end]!.text !== ";" && !(words[end]!.text === "+" && words[end - 1]!.text === "{}")) {
        this.spend();
        end++;
      }
      this.analyze(words, k + 1, end);
      k = end;
    }
  }

  /** Index of the word that names the command in words[from, to), past assignments, reserved
   * words and prefix commands; -1 when an option means no command runs (`command -v lu`). */
  private commandStart(words: readonly Word[], from: number, to: number): number {
    let i = from;
    while (i < to) {
      this.spend();
      const text = words[i]!.text;
      const spec = PREFIXES.get(basename(text));
      if (text === "function") i += 2; // function NAME { ... }
      else if (text === "coproc") i += i + 2 < to && words[i + 2]!.text === "{" ? 2 : 1; // coproc [NAME] {
      else if (RESERVED.has(text) || ASSIGNMENT.test(text)) i++;
      else if (spec) {
        i = this.skipOptions(words, i + 1, to, spec);
        if (i < 0) return -1;
      } else break;
    }
    return i;
  }

  /** Index past the options of a command that `spec` describes, from `i`; -1 for a stop option. */
  private skipOptions(words: readonly Word[], i: number, to: number, spec: Spec): number {
    for (; i < to; i++) {
      this.spend();
      const t = words[i]!.text;
      if (t === "--") return i + 1 + (spec.operands ?? 0);
      if (t === "-") continue;
      if (!t.startsWith("-")) break;
      if (t.startsWith("--")) {
        if (!t.includes("=") && spec.long?.includes(t.slice(2))) i++;
        continue;
      }
      for (let k = 1; k < t.length; k++) {
        const c = t[k]!;
        if (spec.stop?.includes(c)) return -1;
        if (spec.optional?.includes(c)) break;
        if (spec.args?.includes(c)) {
          if (k === t.length - 1) i++;
          break;
        }
      }
    }
    return i + (spec.operands ?? 0);
  }
}

/** The `-c` string of su, flock or script, an option in words[from, until) of the command that
 * ends at `to`: `-c cmd`, `-lc cmd`, `--command cmd` or `--command=cmd`. */
function dashC(words: readonly Word[], from: number, until: number, to: number): Word | undefined {
  for (let k = from; k < until; k++) {
    const w = words[k]!;
    if (w.text === "--") return undefined;
    if (w.text === "--command" || /^-[A-Za-z]*c$/.test(w.text)) return k + 1 < to ? words[k + 1] : undefined;
    if (w.text.startsWith("--command=")) return { ...w, text: w.text.slice("--command=".length) };
  }
  return undefined;
}

/** One `$'...'` escape whose letter is at s[j]: its text and the index after it. */
function ansiEscape(s: string, j: number): [string, number] {
  const e = s[j]!;
  const simple = "abeEfnrtv".indexOf(e);
  if (simple >= 0) return ["\x07\b\x1b\x1b\f\n\r\t\v"[simple]!, j + 1];
  const digits = (re: RegExp) => re.exec(s.slice(j + 1, j + 9))?.[0];
  const hex = e === "x" ? digits(/^[0-9A-Fa-f]{1,2}/) : e === "u" ? digits(/^[0-9A-Fa-f]{1,4}/) : e === "U" ? digits(/^[0-9A-Fa-f]{1,8}/) : undefined;
  if (hex) {
    const code = parseInt(hex, 16);
    return [code <= 0x10ffff ? String.fromCodePoint(code) : "", j + 1 + hex.length];
  }
  const octal = /^[0-7]{1,3}/.exec(s.slice(j, j + 3))?.[0];
  if (octal) return [String.fromCharCode(parseInt(octal, 8) & 0xff), j + octal.length];
  if (e === "c" && j + 1 < s.length) return [String.fromCharCode(s.charCodeAt(j + 1) & 0x1f), j + 2];
  return [e, j + 1];
}

/** Calls that are always fine: help pages and the no-runtime top-level words. */
export function harmless(words: readonly string[]): boolean {
  if (words.length === 0 || words[0] === "--component-verb") return false;
  const end = words.indexOf("--");
  if ((end < 0 ? words : words.slice(0, end)).some(w => w === "--help" || w === "-h")) return true;
  return words[0] === "help";
}
