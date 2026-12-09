// Written by lu init (Luuna). Re-running `lu init` updates this file while this line stays.
// Loads this repository's Luuna context (`lu prime`: open tickets, project memory, prompts)
// into the first prompt of every Pi session. Pi loads project extensions once you trust the
// project. Delete this file to stop it.
export default function luuna(pi: any) {
  let primed = false;
  pi.on("session_start", async () => {
    primed = false;
  });
  pi.on("before_agent_start", async () => {
    if (primed) return;
    primed = true;
    try {
      // pi.exec runs without a shell; on Windows `lu` is a lu.cmd launcher, which only
      // cmd.exe can run.
      const result =
        process.platform === "win32"
          ? await pi.exec("cmd.exe", ["/d", "/s", "/c", "lu prime"], { timeout: 30000 })
          : await pi.exec("lu", ["prime"], { timeout: 30000 });
      const text = String(result?.stdout ?? "").trim();
      if (result?.code !== 0 || !text) {
        primed = false;
        return;
      }
      return {
        message: {
          customType: "luuna-prime",
          content: `Luuna context for this repository (from \`lu prime\`):\n\n${text}`,
          display: false,
        },
      };
    } catch {
      primed = false;
      return;
    }
  });
}
