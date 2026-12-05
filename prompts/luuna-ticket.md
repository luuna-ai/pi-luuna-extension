---
description: Turn a description into well-formed Luuna tickets
argument-hint: "<what needs doing>"
---
Use the luuna skill. Turn this into Luuna tickets: $@

Search existing tickets first (lu_tickets search, lu_tickets query) and file no duplicates. File one ticket per independently shippable change with lu_tickets new-issue: a short imperative title, a --description with the context and a list of acceptance criteria, a --type (task, bug, feature or epic) and a --priority from 0 (highest) to 4. Link dependencies with lu_tickets dep add. End with the ids you filed and one line each on why.
