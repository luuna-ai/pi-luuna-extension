/** Real `lu run events|audit --json` answers captured read-only on 2026-12-06 (trimmed; paths and owner anonymized). */
export const REAL2: Record<string, any> = {
 "scoutingEvents": [
  {
   "schema_version": "0.1",
   "sequence": 1,
   "timestamp": "2026-12-06T17:16:54.841Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "run.created",
   "payload": {
    "state": "queued"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 2,
   "timestamp": "2026-12-06T17:16:54.841Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.started",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "ticket_id": "ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5",
    "ticket_revision": 1,
    "areas": [
     "code-paths",
     "expertise",
     "tests-checks"
    ],
    "budgets": {
     "scouts": 3,
     "cost_usd_micros": 1000000,
     "timeout_seconds": 1800,
     "max_tokens": 2000000
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 3,
   "timestamp": "2026-12-06T17:16:54.849Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "run.running",
   "payload": {
    "state": "running",
    "revision": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 4,
   "timestamp": "2026-12-06T17:16:54.893Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "worktree.created",
   "payload": {
    "repository_id": "pi-luuna-extension",
    "base_commit": "843ea73068ffc1b028cace72221582096c57d221"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 5,
   "timestamp": "2026-12-06T17:16:54.894Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "agent.sandbox",
   "payload": {
    "status": "on",
    "backend": "Seatbelt",
    "agent": "scout",
    "scout_id": "scout-expertise"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 6,
   "timestamp": "2026-12-06T17:16:54.894Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "agent.sandbox",
   "payload": {
    "status": "on",
    "backend": "Seatbelt",
    "agent": "scout",
    "scout_id": "scout-tests-checks"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 7,
   "timestamp": "2026-12-06T17:16:54.894Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "agent.sandbox",
   "payload": {
    "status": "on",
    "backend": "Seatbelt",
    "agent": "scout",
    "scout_id": "scout-code-paths"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 8,
   "timestamp": "2026-12-06T17:16:54.948Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-tests-checks"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 9,
   "timestamp": "2026-12-06T17:16:54.949Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-expertise"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 10,
   "timestamp": "2026-12-06T17:16:54.949Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-code-paths"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 11,
   "timestamp": "2026-12-06T17:16:57.067Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-expertise",
    "tool": "ls",
    "path": "pi-luuna-extension"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 16,
   "timestamp": "2026-12-06T17:17:01.085Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-tests-checks",
    "tool": "ls",
    "path": "pi-luuna-extension/test"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 21,
   "timestamp": "2026-12-06T17:17:01.535Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-code-paths",
    "tool": "read",
    "path": "pi-luuna-extension/package.json"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 26,
   "timestamp": "2026-12-06T17:17:06.395Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-expertise",
    "tool": "find",
    "path": "pi-luuna-extension/.luuna/atlas"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 31,
   "timestamp": "2026-12-06T17:17:06.747Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-code-paths",
    "tool": "ls",
    "path": "pi-luuna-extension/.luuna/atlas"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 36,
   "timestamp": "2026-12-06T17:17:06.750Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-code-paths",
    "tool": "grep",
    "path": "pi-luuna-extension"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 41,
   "timestamp": "2026-12-06T17:17:06.857Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-tests-checks",
    "tool": "grep",
    "path": "pi-luuna-extension/test"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 46,
   "timestamp": "2026-12-06T17:17:11.375Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-expertise",
    "tool": "read",
    "path": "pi-luuna-extension/.luuna/roots/config.yaml"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 51,
   "timestamp": "2026-12-06T17:17:11.560Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-code-paths",
    "tool": "ls",
    "path": "pi-luuna-extension/test"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 56,
   "timestamp": "2026-12-06T17:17:12.438Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scout.tool_call",
   "payload": {
    "scout_id": "scout-tests-checks",
    "tool": "read",
    "path": "pi-luuna-extension/test/extension.test.ts"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 58,
   "timestamp": "2026-12-06T17:17:35.478Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "area": "code-paths",
    "state": "invalid",
    "reason": "evidence[1].quote holds a control character",
    "budget": null,
    "result_hash": null,
    "usage": {
     "elapsed_seconds": 41,
     "cost_usd_micros": 39114,
     "tokens": 27263,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 59,
   "timestamp": "2026-12-06T17:17:35.550Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "area": "tests-checks",
    "state": "valid",
    "reason": null,
    "budget": null,
    "result_hash": "sha256:0da7e6457320808ece4d7f9a785b195290ee1811f13f5a40897dcf1ccbb9f386",
    "usage": {
     "elapsed_seconds": 41,
     "cost_usd_micros": 54303,
     "tokens": 35273,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 60,
   "timestamp": "2026-12-06T17:17:38.421Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "area": "expertise",
    "state": "valid",
    "reason": null,
    "budget": null,
    "result_hash": "sha256:87ea08bbb5bdc638293d0cb169018de92dbf13efac67ed305e040ee169a94c01",
    "usage": {
     "elapsed_seconds": 44,
     "cost_usd_micros": 61230,
     "tokens": 49721,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 61,
   "timestamp": "2026-12-06T17:17:38.529Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.plan_proposed",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "ticket_id": "ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5",
    "plan_id": "plan-ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5",
    "plan_revision": 1,
    "plan_hash": "sha256:e1353c402b8ab80dffc8560f932e9633e801d643a691ad93129099ab67eae282",
    "provenance": {
     "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
     "result_hashes": [
      "sha256:87ea08bbb5bdc638293d0cb169018de92dbf13efac67ed305e040ee169a94c01",
      "sha256:0da7e6457320808ece4d7f9a785b195290ee1811f13f5a40897dcf1ccbb9f386"
     ]
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 62,
   "timestamp": "2026-12-06T17:17:38.535Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "scouting.settled",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "state": "settled",
    "reason": null,
    "plan_id": "plan-ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5",
    "plan_hash": "sha256:e1353c402b8ab80dffc8560f932e9633e801d643a691ad93129099ab67eae282",
    "approval": null,
    "usage": {
     "elapsed_seconds": 126,
     "cost_usd_micros": 154647,
     "tokens": 112257,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 63,
   "timestamp": "2026-12-06T17:17:38.535Z",
   "project_id": "pi-luuna-extension",
   "run_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "type": "run.completed",
   "payload": {
    "scouting_id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
    "state": "completed",
    "reason": null,
    "plan_id": "plan-ticket-a1036a1b-5236-45d1-b74f-79d228d04aa5",
    "plan_hash": "sha256:e1353c402b8ab80dffc8560f932e9633e801d643a691ad93129099ab67eae282",
    "approval": null,
    "usage": {
     "elapsed_seconds": 126,
     "cost_usd_micros": 154647,
     "tokens": 112257,
     "cost_unreported": false
    },
    "revision": 3
   }
  }
 ],
 "scoutingAudit": {
  "schema_version": "luuna-run-audit/1",
  "run": {
   "id": "scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31",
   "project_id": "pi-luuna-extension",
   "kind": "scouting",
   "state": "completed",
   "revision": 3,
   "created_at": "2026-12-06T17:16:54.840Z",
   "updated_at": "2026-12-06T17:17:38.535Z"
  },
  "duration_ms": 43694,
  "event_count": 63,
  "integrity": {
   "ok": true,
   "first_sequence": 1,
   "last_sequence": 63,
   "gaps": [],
   "duplicates": 0,
   "out_of_order": 0,
   "foreign_events": 0,
   "unparsable_timestamps": 0,
   "clock_regressions": 0
  },
  "summary": {
   "phases": 7,
   "gates": 4,
   "failed_gates": 0,
   "errors": 1,
   "warnings": 0,
   "agents": 0
  },
  "phases": [
   {
    "name": "run",
    "outcome": "ok",
    "started_at": "2026-12-06T17:16:54.841Z",
    "ended_at": "2026-12-06T17:16:54.841Z",
    "offset_ms": 0,
    "duration_ms": 0,
    "first_sequence": 1,
    "last_sequence": 1,
    "events": 1
   },
   {
    "name": "scouting",
    "outcome": "ok",
    "started_at": "2026-12-06T17:16:54.841Z",
    "ended_at": "2026-12-06T17:16:54.841Z",
    "offset_ms": 0,
    "duration_ms": 0,
    "first_sequence": 2,
    "last_sequence": 2,
    "events": 1
   },
   {
    "name": "run",
    "outcome": "ok",
    "started_at": "2026-12-06T17:16:54.849Z",
    "ended_at": "2026-12-06T17:16:54.849Z",
    "offset_ms": 8,
    "duration_ms": 0,
    "first_sequence": 3,
    "last_sequence": 3,
    "events": 1
   }
  ],
  "phases_truncated": false,
  "gates": [
   {
    "gate": "sandbox",
    "status": "passed",
    "event": "agent.sandbox",
    "sequence": 5,
    "at": "2026-12-06T17:16:54.894Z",
    "summary": "status: on; agent: scout"
   },
   {
    "gate": "sandbox",
    "status": "passed",
    "event": "agent.sandbox",
    "sequence": 6,
    "at": "2026-12-06T17:16:54.894Z",
    "summary": "status: on; agent: scout"
   },
   {
    "gate": "sandbox",
    "status": "passed",
    "event": "agent.sandbox",
    "sequence": 7,
    "at": "2026-12-06T17:16:54.894Z",
    "summary": "status: on; agent: scout"
   },
   {
    "gate": "outcome",
    "status": "passed",
    "event": "run.completed",
    "sequence": 63,
    "at": "2026-12-06T17:17:38.535Z",
    "summary": "state: completed"
   }
  ],
  "agents": [],
  "issues": [
   {
    "severity": "error",
    "event": "scouting.scout_finished",
    "phase": "scouting",
    "sequence": 58,
    "at": "2026-12-06T17:17:35.478Z",
    "summary": "reason: evidence[1].quote holds a control character; state: invalid; area: code-paths"
   }
  ],
  "issues_truncated": false,
  "event_types": {
   "agent.sandbox": 3,
   "run.completed": 1,
   "run.created": 1,
   "run.running": 1,
   "scout.started": 3,
   "scout.tool_call": 47,
   "scouting.plan_proposed": 1,
   "scouting.scout_finished": 3,
   "scouting.settled": 1,
   "scouting.started": 1,
   "worktree.created": 1
  },
  "flow": "flowchart LR\n  start([\"scouting scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31\"])\n  p0[\"run<br/>1 events \u00b7 0ms\"]\n  start --> p0\n  class p0 ok\n  p1[\"scouting<br/>1 events \u00b7 0ms\"]\n  p0 --> p1\n  class p1 ok\n  p2[\"run<br/>1 events \u00b7 0ms\"]\n  p1 --> p2\n  class p2 ok\n  p3[\"agent<br/>4 events \u00b7 1ms\"]\n  p2 --> p3\n  class p3 ok\n  p4[\"scout<br/>50 events \u00b7 17.5s\"]\n  p3 --> p4\n  class p4 ok\n  p5[\"scouting<br/>",
  "gantt": "gantt\n  title Run scouting-fc02e38b-640a-46e9-adb5-2b0c43958c31\n  dateFormat x\n  axisFormat %M:%S\n  section phases\n  run :p0, 0, 1\n  scouting :p1, 0, 1\n  run :p2, 8, 9\n  agent :p3, 52, 53\n  scout :p4, 107, 17597\n  scouting :crit, p5, 40637, 43694\n  run :p6, 43694, 43695\n"
 },
 "workflowAudit": {
  "schema_version": "luuna-run-audit/1",
  "run": {
   "id": "workflow-1f282f69-ebfb-46c7-affd-869454f842e8",
   "project_id": "dotfiles-mac",
   "kind": "workflow",
   "state": "reviewed",
   "revision": 9,
   "created_at": "2026-12-06T15:34:55.523Z",
   "updated_at": "2026-12-06T15:36:53.104Z"
  },
  "duration_ms": 5584220,
  "event_count": 932,
  "integrity": {
   "ok": true,
   "first_sequence": 1,
   "last_sequence": 932,
   "gaps": [],
   "duplicates": 0,
   "out_of_order": 0,
   "foreign_events": 0,
   "unparsable_timestamps": 0,
   "clock_regressions": 0
  },
  "summary": {
   "phases": 42,
   "gates": 8,
   "failed_gates": 0,
   "errors": 0,
   "warnings": 0,
   "agents": 2
  },
  "phases": [
   {
    "name": "run",
    "outcome": "ok",
    "started_at": "2026-12-06T15:34:55.523Z",
    "ended_at": "2026-12-06T15:34:55.523Z",
    "offset_ms": 0,
    "duration_ms": 0,
    "first_sequence": 1,
    "last_sequence": 2,
    "events": 2
   },
   {
    "name": "plan",
    "outcome": "passed",
    "started_at": "2026-12-06T15:34:55.523Z",
    "ended_at": "2026-12-06T15:35:28.486Z",
    "offset_ms": 0,
    "duration_ms": 32963,
    "first_sequence": 3,
    "last_sequence": 4,
    "events": 2
   },
   {
    "name": "workflow",
    "outcome": "ok",
    "started_at": "2026-12-06T15:35:28.487Z",
    "ended_at": "2026-12-06T15:35:28.487Z",
    "offset_ms": 32964,
    "duration_ms": 0,
    "first_sequence": 5,
    "last_sequence": 5,
    "events": 1
   }
  ],
  "phases_truncated": false,
  "gates": [
   {
    "gate": "approval",
    "status": "passed",
    "event": "plan.approved",
    "sequence": 4,
    "at": "2026-12-06T15:35:28.486Z",
    "summary": "state: approved"
   },
   {
    "gate": "sandbox",
    "status": "passed",
    "event": "agent.sandbox",
    "sequence": 10,
    "at": "2026-12-06T15:35:28.817Z",
    "summary": "status: on; agent: writer"
   },
   {
    "gate": "validation",
    "status": "passed",
    "event": "candidate.validation_finished",
    "sequence": 910,
    "at": "2026-12-06T15:36:28.469Z",
    "summary": "state: reviewing"
   },
   {
    "gate": "sandbox",
    "status": "passed",
    "event": "agent.sandbox",
    "sequence": 911,
    "at": "2026-12-06T15:36:28.490Z",
    "summary": "status: on; agent: reviewer"
   },
   {
    "gate": "review",
    "status": "passed",
    "event": "candidate.review_finished",
    "sequence": 926,
    "at": "2026-12-06T15:36:53.104Z",
    "summary": "state: reviewed"
   },
   {
    "gate": "publication",
    "status": "passed",
    "event": "publication.pushed",
    "sequence": 928,
    "at": "2026-12-06T15:36:55.657Z",
    "summary": "repository_id: dotfiles-mac"
   },
   {
    "gate": "publication",
    "status": "passed",
    "event": "publication.pr_opened",
    "sequence": 929,
    "at": "2026-12-06T15:36:56.950Z",
    "summary": "repository_id: dotfiles-mac"
   },
   {
    "gate": "publication",
    "status": "passed",
    "event": "publication.integrated",
    "sequence": 932,
    "at": "2026-12-06T17:07:59.743Z",
    "summary": "reason: every pull request was observed merged on GitHub by a person; Luuna performed no merge"
   }
  ],
  "agents": [
   {
    "role": "writer",
    "sequence": 11,
    "at": "2026-12-06T15:35:28.876Z",
    "pid": 20369,
    "provider": null,
    "model": null,
    "sandbox": "on"
   },
   {
    "role": "reviewer",
    "sequence": 912,
    "at": "2026-12-06T15:36:28.540Z",
    "pid": 33157,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "sandbox": "on"
   }
  ],
  "issues": [],
  "issues_truncated": false,
  "event_types": {
   "agent.sandbox": 2,
   "attempt.finished": 1,
   "attempt.started": 1,
   "candidate.check_finished": 8,
   "candidate.recorded": 1,
   "candidate.review_finished": 1,
   "candidate.usage": 8,
   "candidate.validation_finished": 1,
   "candidate.validation_started": 1,
   "candidate.worktree_cleaned": 1,
   "check.spawned": 8,
   "pi.agent_end": 1,
   "pi.agent_settled": 1,
   "pi.agent_start": 1,
   "pi.message_end": 16,
   "pi.message_start": 16,
   "pi.message_update": 808,
   "pi.response": 1,
   "pi.spawned": 1,
   "pi.tool_execution_end": 7,
   "pi.tool_execution_start": 7,
   "pi.turn_end": 7,
   "pi.turn_start": 7,
   "plan.approved": 1,
   "plan.ready": 1,
   "publication.integrated": 1,
   "publication.pr_opened": 1,
   "publication.pushed": 1,
   "publication.requested": 1,
   "review.prompt_sent": 1,
   "review.started": 1,
   "review.tool_call": 6,
   "review.usage_settled": 1,
   "run.created": 1,
   "run.exploring": 1,
   "run.implementing": 1,
   "run.validating": 1,
   "workflow.hands_off": 1,
   "workflow.hands_off_resumed": 2,
   "worktree.changes": 1,
   "worktree.created": 1,
   "worktree.leased": 1,
   "worktree.released": 1
  },
  "flow": "flowchart LR\n  start([\"workflow workflow-1f282f69-ebfb-46c7-affd-869454f842e8\"])\n  p0[\"run<br/>2 events \u00b7 0ms\"]\n  start --> p0\n  class p0 ok\n  p1[\"plan<br/>2 events \u00b7 33.0s\"]\n  p0 --> p1\n  class p1 ok\n  p2[\"workflow<br/>1 events \u00b7 0ms\"]\n  p1 --> p2\n  class p2 ok\n  p3[\"run<br/>1 events \u00b7 0ms\"]\n  p2 --> p3\n  class p3 ok\n  p4[\"attempt<br/>1 events \u00b7 0ms\"]\n  p3 --> p4\n  class p4 ok\n  p5[\"agent<br/>878",
  "gantt": "gantt\n  title Run workflow-1f282f69-ebfb-46c7-affd-869454f842e8\n  dateFormat x\n  axisFormat %M:%S\n  section phases\n  run :p0, 0, 1\n  plan :p1, 0, 32963\n  workflow :p2, 32964, 32965\n  run :p3, 33093, 33094\n  attempt :p4, 33093, 33094\n  agent :p5, 33094, 90027\n  attempt :p6, 90027, 90028\n  candidate :"
 }
};
