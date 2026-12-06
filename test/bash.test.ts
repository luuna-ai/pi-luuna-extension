import { test } from "node:test";
import assert from "node:assert/strict";
import { harmless, luCalls } from "../src/bash.ts";

const PLAN = [["plan", "list"]];

test("finds lu calls in each command segment", () => {
  assert.deepEqual(luCalls("lu tickets ready --json"), [["tickets", "ready", "--json"]]);
  assert.deepEqual(luCalls("cd x && lu plan list; echo ok | lu run show 3"), [["plan", "list"], ["run", "show", "3"]]);
  assert.deepEqual(luCalls("FOO=1 env /usr/local/bin/lu repos list"), [["repos", "list"]]);
  assert.deepEqual(luCalls('echo "$(lu explore start)"'), [["explore", "start"]]);
  assert.deepEqual(luCalls('lu tickets show "$(lu plan list)"'), [["plan", "list"], ["tickets", "show", "$(lu plan list)"]]);
  assert.deepEqual(luCalls("ls -la; cat lu.txt; git lu"), []);
});

test("reads quotes, escapes, comments and redirections like a shell", () => {
  // A quoted argument is one word, not a command: the separator inside it starts nothing.
  assert.deepEqual(luCalls("lu tickets new-issue --title 'a; lu plan list'"), [["tickets", "new-issue", "--title", "a; lu plan list"]]);
  assert.deepEqual(luCalls('"lu" plan list'), PLAN);
  assert.deepEqual(luCalls(String.raw`\lu plan list`), PLAN);
  assert.deepEqual(luCalls("~/.local/bin/lu plan list"), PLAN);
  assert.deepEqual(luCalls("lu plan list > out.txt 2>&1"), PLAN);
  assert.deepEqual(luCalls("lu plan list &>/dev/null &"), PLAN);
  assert.deepEqual(luCalls("cd x && lu tickets ready --json 2>/dev/null | head -20"), [["tickets", "ready", "--json"]]);
  assert.deepEqual(luCalls("if lu plan list; then :; fi"), PLAN);
  assert.deepEqual(luCalls("while true; do lu plan list; done"), PLAN);
  assert.deepEqual(luCalls("! lu plan list || echo no"), PLAN);
  assert.deepEqual(luCalls("{ lu plan list; }"), PLAN);
  assert.deepEqual(luCalls("(cd x && lu plan list)"), PLAN);
  assert.deepEqual(luCalls("diff <(lu plan list) x"), PLAN);
  assert.deepEqual(luCalls("x=${y:-$(lu plan list)}"), PLAN);
  assert.deepEqual(luCalls("lu plan \\\n  list"), PLAN);
  assert.deepEqual(luCalls("echo hi # lu plan list"), []);
  assert.deepEqual(luCalls("# lu plan list\nls"), []);
});

test("reads a here-document as data unless a shell runs it", () => {
  // An apostrophe in the body hides nothing after it.
  assert.deepEqual(luCalls("cat > notes.md <<EOF\nDon't run\nlu plan list\nEOF\nlu run show 1"), [["run", "show", "1"]]);
  assert.deepEqual(luCalls("cat > notes.md <<-EOF\n\tlu plan list\n\tEOF\nls"), []);
  // An unquoted delimiter still runs the body's substitutions; a quoted one does not.
  assert.deepEqual(luCalls("cat > x.md <<EOF\n$(lu plan list)\nEOF"), PLAN);
  assert.deepEqual(luCalls("cat > x.md <<'EOF'\n$(lu plan list)\nEOF"), []);
});

test("follows sh, bash and zsh -c strings", () => {
  assert.deepEqual(luCalls('bash -c "lu plan list"'), PLAN);
  assert.deepEqual(luCalls("sh -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("zsh -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("/bin/bash -lc 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash -ec 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash -l -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash --login -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash -euo pipefail -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash -O extglob -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("fish --command='lu plan list'"), PLAN);
  assert.deepEqual(luCalls('sh -c "cd x && lu plan list; lu run show 1" _ arg'), [["plan", "list"], ["run", "show", "1"]]);
  assert.deepEqual(luCalls("sudo -u me bash -lc 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("bash -c 'echo $(lu plan list)'"), PLAN);
  // Not calls: the string does not run lu, or the shell runs a script file this cannot read.
  assert.deepEqual(luCalls("bash -c 'echo lu; grep lu file'"), []);
  assert.deepEqual(luCalls('bash -c "ls" lu plan list'), []);
  assert.deepEqual(luCalls("bash run.sh lu plan list"), []);
  assert.deepEqual(luCalls("echo 'bash -c \"lu plan list\"'"), []);
});

test("follows scripts fed to a shell on stdin", () => {
  assert.deepEqual(luCalls("bash <<'EOF'\nset -e\nlu plan list\nEOF"), PLAN);
  assert.deepEqual(luCalls('sh <<< "lu plan list"'), PLAN);
  assert.deepEqual(luCalls("echo 'lu plan list' | sh"), PLAN);
  assert.deepEqual(luCalls("printf 'cd x\\nlu plan list\\n' | bash -s"), PLAN);
  assert.deepEqual(luCalls("cat <<EOF | bash\nlu plan list\nEOF"), PLAN);
  assert.deepEqual(luCalls("echo 'lu plan list' | grep lu"), []);
  assert.deepEqual(luCalls("echo 'lu plan list' | bash run.sh"), []);
});

test("follows eval and watch", () => {
  assert.deepEqual(luCalls("eval lu plan list"), PLAN);
  assert.deepEqual(luCalls('eval "lu plan list"'), PLAN);
  assert.deepEqual(luCalls("eval 'x=1; lu plan list'"), PLAN);
  assert.deepEqual(luCalls("eval \"$(lu plan list)\""), PLAN);
  assert.deepEqual(luCalls("watch -n 5 lu plan list"), PLAN);
  assert.deepEqual(luCalls("watch 'lu plan list | head'"), PLAN);
  assert.deepEqual(luCalls("eval echo lu"), []);
  assert.deepEqual(luCalls("watch -n 1 echo lu"), []);
});

test("follows xargs", () => {
  assert.deepEqual(luCalls("xargs lu run show"), [["run", "show"]]);
  assert.deepEqual(luCalls("ls | xargs lu"), [[]]);
  assert.deepEqual(luCalls("xargs -n 1 -P 4 lu run show"), [["run", "show"]]);
  assert.deepEqual(luCalls("xargs -I{} lu run show {}"), [["run", "show", "{}"]]);
  assert.deepEqual(luCalls("ls | xargs -0 -r -I {} lu run show {}"), [["run", "show", "{}"]]);
  assert.deepEqual(luCalls("xargs --max-args=1 --delimiter '\\n' lu run show"), [["run", "show"]]);
  assert.deepEqual(luCalls("xargs -I % sh -c 'lu run show %'"), [["run", "show", "%"]]);
  assert.deepEqual(luCalls("ls | xargs grep lu"), []);
  assert.deepEqual(luCalls("xargs -I lu echo lu"), []);
});

test("follows find -exec, -execdir, -ok and -okdir", () => {
  assert.deepEqual(luCalls(String.raw`find . -name '*.md' -exec lu memory prime --files {} \;`), [["memory", "prime", "--files", "{}"]]);
  assert.deepEqual(luCalls("find . -execdir lu plan list ';'"), PLAN);
  assert.deepEqual(luCalls('find . -ok lu plan list ";"'), PLAN);
  assert.deepEqual(luCalls(String.raw`find . -okdir lu plan list \;`), PLAN);
  assert.deepEqual(luCalls("find . -type f -exec lu plan show {} +"), [["plan", "show", "{}"]]);
  assert.deepEqual(luCalls(String.raw`find . -exec grep -l x {} \; -exec lu plan list \;`), PLAN);
  assert.deepEqual(luCalls(String.raw`find . -exec sh -c 'lu run show "$1"' _ {} \;`), [["run", "show", "$1"]]);
  assert.deepEqual(luCalls(String.raw`find . -exec grep lu {} \;`), []);
  assert.deepEqual(luCalls("find . -name lu -print"), []);
});

test("skips timeout, nice, stdbuf, caffeinate and other prefixes with their options", () => {
  assert.deepEqual(luCalls("timeout 5 lu plan list"), PLAN);
  assert.deepEqual(luCalls("timeout -s KILL -k 2 10s lu plan list"), PLAN);
  assert.deepEqual(luCalls("gtimeout --kill-after=1 --preserve-status 5 lu plan list"), PLAN);
  assert.deepEqual(luCalls("nice lu plan list"), PLAN);
  assert.deepEqual(luCalls("nice -n 10 lu plan list"), PLAN);
  assert.deepEqual(luCalls("nice -10 lu plan list"), PLAN);
  assert.deepEqual(luCalls("ionice -c 3 lu plan list"), PLAN);
  assert.deepEqual(luCalls("stdbuf -oL -e0 lu plan list"), PLAN);
  assert.deepEqual(luCalls("stdbuf -o L lu plan list"), PLAN);
  assert.deepEqual(luCalls("caffeinate -i -t 60 lu plan list"), PLAN);
  assert.deepEqual(luCalls("caffeinate -dimsu lu plan list"), PLAN);
  assert.deepEqual(luCalls("nohup nice -n 5 timeout 9 lu plan list &"), PLAN);
  assert.deepEqual(luCalls("sudo -u root -E -- lu plan list"), PLAN);
  assert.deepEqual(luCalls("env -i -u HOME FOO=1 lu plan list"), PLAN);
  assert.deepEqual(luCalls("exec -a name lu plan list"), PLAN);
  assert.deepEqual(luCalls("command -p lu plan list"), PLAN);
  assert.deepEqual(luCalls("time -p lu plan list"), PLAN);
  assert.deepEqual(luCalls("setsid -f unbuffer lu plan list"), PLAN);
  // Not calls: the prefixed command is something else, or the option means nothing runs.
  assert.deepEqual(luCalls("timeout 5 grep lu file"), []);
  assert.deepEqual(luCalls("nice -n 5 echo lu"), []);
  assert.deepEqual(luCalls("command -v lu"), []);
  assert.deepEqual(luCalls("command -V lu"), []);
  assert.deepEqual(luCalls("sudo -l lu plan list"), []);
});

test("treats a command substitution that names lu, used as the command name, as lu", () => {
  assert.deepEqual(luCalls('"$(command -v lu)" plan list'), PLAN);
  assert.deepEqual(luCalls("$(which lu) plan list"), PLAN);
  assert.deepEqual(luCalls("`which lu` plan list"), PLAN);
  assert.deepEqual(luCalls('"`command -v luuna`" plan list'), PLAN);
  assert.deepEqual(luCalls('"$(dirname "$(which lu)")/lu" plan list'), PLAN);
  assert.deepEqual(luCalls("$(npm bin)/lu plan list"), PLAN);
  assert.deepEqual(luCalls("sudo $(type -P lu) plan list"), PLAN);
  // A substitution that runs lu is that call; the same call is reported once.
  assert.deepEqual(luCalls("$(lu plan list) x"), PLAN);
  assert.deepEqual(luCalls('bash -c "echo $(lu plan list)"'), PLAN);
  // Not calls: the substitution is an argument, or does not name lu.
  assert.deepEqual(luCalls('echo "$(which lu)"'), []);
  assert.deepEqual(luCalls('ls "$(dirname "$(command -v lu)")"'), []);
  assert.deepEqual(luCalls('"$(git rev-parse --show-toplevel)/scripts/check.sh" lu'), []);
});

test("follows strings three levels deep, then counts any lu word as a call", () => {
  assert.deepEqual(luCalls(String.raw`bash -c "bash -c \"bash -c 'lu plan list'\""`), PLAN);
  // A fourth level is not parsed: a word naming lu is blocked with no verb.
  assert.deepEqual(luCalls(String.raw`bash -c "bash -c \"bash -c 'eval lu plan list'\""`), [[]]);
  assert.deepEqual(luCalls(String.raw`bash -c "bash -c \"bash -c 'eval echo hi'\""`), []);
  // So is a substitution nested past the limit.
  assert.deepEqual(luCalls("$(".repeat(40) + "lu plan list" + ")".repeat(40)), [[]]);
  assert.deepEqual(luCalls("$(".repeat(40) + "ls" + ")".repeat(40)), []);
});

test("does not flag lu when it is only an argument", () => {
  for (const command of [
    "echo lu",
    "grep lu file",
    'grep -rn "lu plan list" docs',
    'git commit -m "run lu plan list; then lu run show"',
    'echo "lu plan list" > notes.txt',
    "printf '%s\\n' lu",
    "which lu",
    "type lu",
    "luna plan list",
    "./lu-helper.sh plan list",
    "lu.sh plan list",
    // A lookup whose output is thrown away prints nothing, so it cannot become a command.
    "if $(command -v lu >/dev/null 2>&1); then echo yes; fi",
    "$(command -V lu >&2) x",
    // Arithmetic is not a command.
    "echo $(( lu + 1 ))",
    "(( lu = 2 ))",
    // A here-document with a backslash-quoted delimiter runs nothing.
    "cat > x.md <<\\EOF\n$(lu plan list)\nEOF",
  ]) assert.deepEqual(luCalls(command), [], command);
  assert.deepEqual(luCalls("if command -v lu >/dev/null 2>&1; then lu tickets ready; fi"), [["tickets", "ready"]]);
  assert.deepEqual(luCalls("echo $(( $(lu plan list) + 1 ))"), PLAN);
  assert.deepEqual(luCalls("$((lu plan list) | wc -l)"), PLAN);
});

test("counts substitution output used as code as a call when lu is in it", () => {
  // The output cannot be known, so lu as an argument or input of the substitution blocks it.
  for (const command of [
    "bash -c \"$(cat <<'EOF'\nlu plan list\nEOF\n)\"",
    "eval \"$(cat <<'EOF'\nlu plan list\nEOF\n)\"",
    "sh -c \"$(printf 'lu plan list')\"",
    "eval \"$(echo 'lu plan list')\"",
    "eval \"x $(echo '; lu plan list')\"",
    "watch \"$(echo lu plan list)\"",
    "$(echo 'lu plan list')",
    "`echo 'lu plan list'`",
    "source <(echo 'lu plan list')",
    "bash <(cat <<'EOF'\nlu plan list\nEOF\n)",
  ]) assert.deepEqual(luCalls(command), [[]], command);
  for (const command of ["eval \"$(ssh-agent -s)\"", "bash -c \"$(cat setup.sh)\"", "source <(kubectl completion bash)"]) {
    assert.deepEqual(luCalls(command), [], command);
  }
});

test("lexes case patterns, quoted braces, arithmetic and $'...' without losing later commands", () => {
  assert.deepEqual(luCalls("x=$(case a in a) echo hi;; esac); lu plan list"), PLAN);
  assert.deepEqual(luCalls('echo "$(case a in a) lu plan list;; esac)"'), PLAN);
  assert.deepEqual(luCalls('echo "$(if x; then case $y in (a) echo;; esac; fi) ok"; lu plan list'), PLAN);
  assert.deepEqual(luCalls("echo ${x:-'}'}; lu plan list"), PLAN);
  assert.deepEqual(luCalls('echo "${x:-"}"}"; lu plan list'), PLAN);
  assert.deepEqual(luCalls('echo "${x:-$(lu plan list)}"'), PLAN);
  assert.deepEqual(luCalls("(( a << 2 ))\nlu plan list"), PLAN);
  assert.deepEqual(luCalls("for ((i = 0; i < 3; i++)); do lu plan list; done"), PLAN);
  assert.deepEqual(luCalls("function f { lu plan list; }"), PLAN);
  assert.deepEqual(luCalls("function f() { lu plan list; }"), PLAN);
  assert.deepEqual(luCalls("coproc lu plan list"), PLAN);
  assert.deepEqual(luCalls("coproc worker { lu plan list; }"), PLAN);
  assert.deepEqual(luCalls(String.raw`$'\x6cu' plan list`), PLAN);
  assert.deepEqual(luCalls(String.raw`$'\154\165' plan list`), PLAN);
  assert.deepEqual(luCalls(String.raw`$'l\U00000075' plan list`), PLAN);
  assert.deepEqual(luCalls(String.raw`$'it\'s'; lu plan list`), PLAN);
});

test("follows source, stdin scripts, su -c, flock, script and busybox", () => {
  assert.deepEqual(luCalls(". /dev/stdin <<< 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("source /dev/stdin <<'EOF'\nlu plan list\nEOF"), PLAN);
  assert.deepEqual(luCalls("bash /dev/stdin <<< 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("cat - <<'EOF' | sh\nlu plan list\nEOF"), PLAN);
  assert.deepEqual(luCalls("fish --command 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("eval -- lu plan list"), PLAN);
  assert.deepEqual(luCalls("su -c 'lu plan list' me"), PLAN);
  assert.deepEqual(luCalls("su - me -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("runuser -u me -- lu plan list"), PLAN);
  assert.deepEqual(luCalls("runuser -l me -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("flock /tmp/lock lu plan list"), PLAN);
  assert.deepEqual(luCalls("flock -n -w 5 /tmp/lock -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("script -q /dev/null lu plan list"), PLAN);
  assert.deepEqual(luCalls("script -qc 'lu plan list' /dev/null"), PLAN);
  assert.deepEqual(luCalls("busybox sh -c 'lu plan list'"), PLAN);
  assert.deepEqual(luCalls("busybox timeout 5 lu plan list"), PLAN);
  // Not calls: a sourced file, or a locked or recorded command that is not lu.
  assert.deepEqual(luCalls("source ./env.sh lu"), []);
  assert.deepEqual(luCalls("flock /tmp/lock -c 'echo lu'"), []);
  assert.deepEqual(luCalls("script -q /dev/null git log --grep lu"), []);
  assert.deepEqual(luCalls("su -c 'whoami' lu"), []);
});

/** Best of `n` runs, in ms: the least disturbed by machine load. */
function bestOf(n: number, fn: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

test("stays fast and bounded on 1 MB hostile commands", () => {
  const MB = 1 << 20;
  // Wall-clock limits flake under load (runtime builds, the parallel test runner), so time is checked
  // for growth, not speed: each 1 MB case is compared with the same case at 256 KB, measured in the
  // same process right before it, each as the best of 3 runs (which drops GC pauses). Linear work
  // grows ~4x, quadratic ~16x; the bound (10x plus 50 ms for noise on tiny timings) sits between.
  // A real quadratic scan of 1 MB takes far longer than the hard 5 s ceiling (normal: under 110 ms).
  const SMALL = MB / 4;
  const fill = (unit: string, tail: string) => (size: number) => unit.repeat(Math.ceil(size / unit.length)) + tail;
  const nest = (size: number) => {
    let q = "lu plan list";
    while (q.length < size) q = "bash -c " + JSON.stringify(q);
    return q;
  };
  const cases: [string, (size: number) => string, string[][] | undefined][] = [
    ["xargs chain", fill("xargs ", "lu plan list"), PLAN],
    ["xargs options chain", fill("xargs -n 1 -I{} ", "lu plan list"), PLAN],
    ["prefix chain", fill("sudo -u x nice -n 1 timeout 5 ", "lu plan list"), PLAN],
    ["find -exec chain", fill("find . -exec ", "lu plan list \\;"), undefined],
    ["nested ${", fill("echo ${x:-", "$(lu plan list)"), undefined],
    ["nested $(", fill("$(", "lu plan list"), undefined],
    ["nested $((", fill("$((", "$(lu plan list)"), undefined],
    ["nested bash -c", nest, undefined],
    ["eval chain", fill("eval ", "lu plan list"), undefined],
    ["separators", fill(";", "lu plan list"), PLAN],
    ["repeated calls", fill("lu plan list; ", ""), PLAN],
    ["case patterns", fill("case x in a) ", "lu plan list"), PLAN],
  ];
  for (const [name, build, expected] of cases) {
    const small = build(SMALL);
    const command = build(MB);
    const base = bestOf(3, () => luCalls(small));
    let calls: string[][] = [];
    const ms = bestOf(3, () => (calls = luCalls(command)));
    assert.ok(ms < 5_000, `${name} took ${Math.round(ms)} ms (hard ceiling 5 s)`);
    assert.ok(ms < 10 * base + 50, `${name}: ${Math.round(ms)} ms at 1 MB vs ${base.toFixed(1)} ms at 256 KB, more than linear growth`);
    assert.ok(process.memoryUsage().heapUsed < 512 * MB, `${name} left a ${process.memoryUsage().heapUsed} byte heap`);
    if (expected) assert.deepEqual(calls, expected, name);
    else assert.ok(calls.length > 0, `${name} found no call`);
  }
});

test("only help is exempt from local dispatch checks", () => {
  assert.ok(!harmless([]));
  assert.ok(!harmless(["--component-verb", "tickets", "ready"]));
  // Help after `--` is an argument, not a help flag.
  assert.ok(!harmless(["tickets", "new-issue", "--", "--help"]));
  assert.ok(!harmless(["plan", "list", "--", "-h"]));
  assert.ok(harmless(["plan", "-h", "--", "x"]));
  // lu reads `--title -h` as a help request (checked with lu tickets ready --assignee -h), so it is help.
  assert.ok(harmless(["tickets", "ready", "--assignee", "-h"]));
  assert.ok(!harmless(["tickets", "ready", "--assignee=-h"]));
  assert.ok(harmless(["plan", "--help"]));
  assert.ok(!harmless(["prime"])); // the checkout trust and native probe still apply
  assert.ok(!harmless(["plan", "list"]));
});
