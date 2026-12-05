---
description: Create a Luuna expert - a memory domain seeded with what this repository teaches about one area
argument-hint: "<area, e.g. testing or the payments service>"
---
Use the luuna skill. Create a Luuna expert for: ${@:-ask me which area}

1. lu_memory status and lu_memory search for the area; reuse an existing domain if one fits.
2. Otherwise choose a short lowercase domain name and create it with lu_memory add-domain.
3. Read the code for that area (entry points, tests, configuration). Record only what a future agent would get wrong without being told, with lu_memory record: conventions (--type convention), decisions with their rationale (--type decision), and known failure modes (--type failure with --description and --resolution). Cite files with --files. Five strong records beat twenty weak ones.
4. Show me the records you made and tell me to run /luuna-sync to commit them.
