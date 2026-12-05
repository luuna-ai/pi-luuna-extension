---
description: Write a reusable agent prompt and store it as a versioned Luuna prompt
argument-hint: "<what the agent should do>"
---
Use the luuna skill. Write an agent prompt for: ${@:-ask me what the agent should do}

1. lu_prompts query to see existing prompts and reuse or extend one if it fits (lu_prompts show, lu_prompts history).
2. Draft the prompt: role, inputs, the steps it follows in this repository (tickets, memory, checks), what it must never do, and what it returns. Show me the draft before storing it.
3. When I agree, store it with lu_prompts create (args ["--help"] shows the flags), then lu_prompts emit so every agent harness gets the file. Never edit emitted files.
4. Tell me the prompt's name and to run /luuna-sync to commit it.
