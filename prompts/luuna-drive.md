---
description: Drive one ticket through the Luuna runtime end to end, autonomously (runtime mode)
---
Use the luuna-runtime skill. Drive "$@" through the Luuna runtime from ticket to pull request without waiting on me; if no id was given, take the highest-priority ready ticket. Do not implement any code yourself.

1. Preflight with lu_runtime: health (note the build hash), baselines, run list, and the preflight warnings in the <luuna> context. Clear what you can (start a baseline, wait for a run slot); file anything else as a dogfood ticket.
2. If the id is a Missions issue, adopt it with tickets adopt.
3. Scout it with a --timeout that covers the required checks, then read the plan with plan show.
4. Run approve-policy on the plan with --json. If it passes, go on. If not, name the failed rules; re-scout when the plan itself is at fault, otherwise approve it with plan approve --hands-off as the delegated approver. Never pass --acknowledge-hash or --approved-by.
5. Follow the run with lu_runtime run follow until it settles. On a stop, read run show, run events and run audit, file the pain point, and repair or move on.
6. Report the pull request url, what validation and review said, and the dogfood tickets you filed. Merging is mine.

File every refusal, stall or surprise with lu_runtime dogfood (exact output and run id) as it happens.
