/** Real `lu run events --json` answers captured read-only on 2026-12-06: a failed baseline (npm-ci failed,
 * npm-test blocked), a passed baseline and a settled scouting. Output chunks, tool calls and process details
 * are dropped; paths and owner anonymized. */
export const REAL3: Record<string, any[]> = {
 "baselineFailedEvents": [
  {
   "schema_version": "0.1",
   "sequence": 1,
   "timestamp": "2026-12-06T18:14:06.990Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "run.created",
   "payload": {
    "state": "queued"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 2,
   "timestamp": "2026-12-06T18:14:06.994Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "run.running",
   "payload": {
    "kind": "baseline",
    "repository_id": "pi-luuna-extension",
    "state": "running",
    "revision": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 3,
   "timestamp": "2026-12-06T18:14:07.549Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "baseline.worktree.created",
   "payload": {
    "repository_id": "pi-luuna-extension",
    "path": "/home/dev/.luuna-data/baseline-worktrees/00c76809-28c5-4488-ab6b-673d89cc06d5/pi-luuna-extension",
    "commit": "843ea73068ffc1b028cace72221582096c57d221"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 4,
   "timestamp": "2026-12-06T18:14:07.759Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "baseline.started",
   "payload": {
    "baseline_id": "a3322263-6956-4f55-9d61-52e0f4b3e7a5",
    "repository_id": "pi-luuna-extension",
    "manifest_hash": "sha256:26d6e8e8392e0ecf8bec159eb96eb5efdda24003bf165306618bafd4104f5cb2",
    "manifest_revision": 2,
    "commit": "843ea73068ffc1b028cace72221582096c57d221",
    "tree": "cd84741588e051f450dd7e628eff5ff59aac38f3",
    "environment_fingerprint": "sha256:2351857a06bc4c6be343c1db6ab0ebed5e54eb81612bfd3109c7e0e83ed3fccc",
    "required_checks": [
     "npm-ci",
     "npm-test"
    ],
    "recipes": [
     "npm-ci",
     "npm-test"
    ],
    "checkout": {
     "kind": "luuna_worktree",
     "reason": "the checkout has 0 staged, 0 unstaged, 2 untracked and 0 conflicted paths outside .luuna/ (.opencode/, .pi/), so the checks ran in a temporary Luuna-owned worktree at 843ea73068ffc1b028cace72221582096c57d221; the checkout was not touched",
     "developer_changes": {
      "staged": 0,
      "unstaged": 0,
      "untracked": 2,
      "conflicted": 0,
      "paths": [
       ".opencode/",
       ".pi/"
      ],
      "truncated": false
     }
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 5,
   "timestamp": "2026-12-06T18:14:07.765Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "check.started",
   "payload": {
    "recipe_id": "npm-ci",
    "command": [
     "npm",
     "ci",
     "--ignore-scripts",
     "--no-audit",
     "--no-fund"
    ],
    "cwd": ".",
    "required": true,
    "timeout_seconds": 900
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 10,
   "timestamp": "2026-12-06T18:14:08.385Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "check.finished",
   "payload": {
    "result": {
     "schema_version": "0.1",
     "id": "0d36ca14-8f15-403e-9cff-388d641422d9",
     "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
     "repository_id": "pi-luuna-extension",
     "recipe_id": "npm-ci",
     "candidate_hash": "sha256:bf857c0c82f98be96d3e8f06c75a3a831cffd8cb35e320afea89040673bfbc1a",
     "commit": "843ea73068ffc1b028cace72221582096c57d221",
     "environment_fingerprint": "sha256:d766ec60c3ab28f726c469777e32bb310017e23e1e5fe54888ae8497b58c16af",
     "command": [
      "npm",
      "ci",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund"
     ],
     "status": "failed",
     "exit_code": 1,
     "artifact_refs": [
      "npm-ci.stdout",
      "npm-ci.stderr"
     ],
     "cwd": ".",
     "started_at": "2026-12-06T18:14:07.771Z",
     "finished_at": "2026-12-06T18:14:08.379Z",
     "reason": "exit code 1",
     "artifact_hashes": {
      "npm-ci.stderr": "sha256:d2298d43a18e1cb25cb43bd54d40d057a2803a69b1ce5e7b905eb2553cfde0a0",
      "npm-ci.stdout": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
     }
    },
    "pid": 70571,
    "tool_version": "11.21.3",
    "reaped_descendants": [],
    "artifacts": [
     {
      "name": "stdout",
      "sha256": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "bytes": 0,
      "retained_bytes": 0,
      "truncated": false
     },
     {
      "name": "stderr",
      "sha256": "sha256:d2298d43a18e1cb25cb43bd54d40d057a2803a69b1ce5e7b905eb2553cfde0a0",
      "bytes": 4245,
      "retained_bytes": 4245,
      "truncated": false
     }
    ]
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 11,
   "timestamp": "2026-12-06T18:14:08.386Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "check.started",
   "payload": {
    "recipe_id": "npm-test",
    "command": [
     "npm",
     "test"
    ],
    "cwd": ".",
    "required": true,
    "timeout_seconds": 900
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 39,
   "timestamp": "2026-12-06T18:14:13.855Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "check.finished",
   "payload": {
    "result": {
     "schema_version": "0.1",
     "id": "54be33c7-49d7-463b-99e0-b3176ebe21ed",
     "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
     "repository_id": "pi-luuna-extension",
     "recipe_id": "npm-test",
     "candidate_hash": "sha256:bf857c0c82f98be96d3e8f06c75a3a831cffd8cb35e320afea89040673bfbc1a",
     "commit": "843ea73068ffc1b028cace72221582096c57d221",
     "environment_fingerprint": "sha256:d766ec60c3ab28f726c469777e32bb310017e23e1e5fe54888ae8497b58c16af",
     "command": [
      "npm",
      "test"
     ],
     "status": "blocked",
     "exit_code": 1,
     "artifact_refs": [
      "npm-test.stdout",
      "npm-test.stderr"
     ],
     "cwd": ".",
     "started_at": "2026-12-06T18:14:08.387Z",
     "finished_at": "2026-12-06T18:14:13.845Z",
     "reason": "missing dependency: package `@earendil-works/pi-tui` is not installed (Cannot find module); add a dependency-preparation recipe (for example `npm ci` or `python -m pip install -r requirements.txt`) before the tests in the manifest, since candidate checks run in a fresh worktree without ignored files such as node_modules/ or .venv/",
     "artifact_hashes": {
      "npm-test.stderr": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "npm-test.stdout": "sha256:203a1748ddf68dc14b27b4a7cb45541fc6909b937f2704c873e3b07b237b37ac"
     }
    },
    "pid": 70836,
    "tool_version": "11.21.3",
    "reaped_descendants": [],
    "artifacts": [
     {
      "name": "stdout",
      "sha256": "sha256:203a1748ddf68dc14b27b4a7cb45541fc6909b937f2704c873e3b07b237b37ac",
      "bytes": 10777,
      "retained_bytes": 10777,
      "truncated": false
     },
     {
      "name": "stderr",
      "sha256": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "bytes": 0,
      "retained_bytes": 0,
      "truncated": false
     }
    ]
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 40,
   "timestamp": "2026-12-06T18:14:13.880Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "baseline.finished",
   "payload": {
    "baseline_id": "a3322263-6956-4f55-9d61-52e0f4b3e7a5",
    "status": "blocked",
    "reason": "npm-ci: Failed (exit code 1); npm-test: Blocked (missing dependency: package `@earendil-works/pi-tui` is not installed (Cannot find module); add a dependency-preparation recipe (for example `npm ci` or `python -m pip install -r requirements.txt`) before the tests in the manifest, since candidate checks run in a fresh worktree without ignored files such as node_modules/ or .venv/); the checks ran in a temporary Luuna-owned worktree at the recorded commit because the checkout has changes outside .luuna/, so files Git does not track (installed dependencies, .env files, build caches) and submodule contents were not there; if the checks need them, run lu repos tidy --stash and start the baseline again to run it in the checkout (lu repos tidy --restore brings the changes back)",
    "results": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 41,
   "timestamp": "2026-12-06T18:14:14.236Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "baseline.worktree.removed",
   "payload": {
    "repository_id": "pi-luuna-extension",
    "path": "/home/dev/.luuna-data/baseline-worktrees/00c76809-28c5-4488-ab6b-673d89cc06d5/pi-luuna-extension",
    "by": "baseline"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 42,
   "timestamp": "2026-12-06T18:14:14.241Z",
   "project_id": "pi-luuna-extension",
   "run_id": "00c76809-28c5-4488-ab6b-673d89cc06d5",
   "type": "run.failed",
   "payload": {
    "reason": "npm-ci: Failed (exit code 1); npm-test: Blocked (missing dependency: package `@earendil-works/pi-tui` is not installed (Cannot find module); add a dependency-preparation recipe (for example `npm ci` or `python -m pip install -r requirements.txt`) before the tests in the manifest, since candidate checks run in a fresh worktree without ignored files such as node_modules/ or .venv/); the checks ran in a temporary Luuna-owned worktree at the recorded commit because the checkout has changes outside .luuna/, so files Git does not track (installed dependencies, .env files, build caches) and submodule contents were not there; if the checks need them, run lu repos tidy --stash and start the baseline again to run it in the checkout (lu repos tidy --restore brings the changes back)",
    "baseline_status": "blocked",
    "prerequisite": null,
    "state": "failed",
    "revision": 3
   }
  }
 ],
 "baselinePassedEvents": [
  {
   "schema_version": "0.1",
   "sequence": 1,
   "timestamp": "2026-12-06T18:14:33.164Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "run.created",
   "payload": {
    "state": "queued"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 2,
   "timestamp": "2026-12-06T18:14:33.170Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "run.running",
   "payload": {
    "kind": "baseline",
    "repository_id": "pi-luuna-extension",
    "state": "running",
    "revision": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 3,
   "timestamp": "2026-12-06T18:14:33.392Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "baseline.worktree.created",
   "payload": {
    "repository_id": "pi-luuna-extension",
    "path": "/home/dev/.luuna-data/baseline-worktrees/cba0ad6f-7658-435d-ad97-b1a1254fb3b0/pi-luuna-extension",
    "commit": "843ea73068ffc1b028cace72221582096c57d221"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 4,
   "timestamp": "2026-12-06T18:14:33.561Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "baseline.started",
   "payload": {
    "baseline_id": "05be242b-4881-4f56-bd1f-847480927178",
    "repository_id": "pi-luuna-extension",
    "manifest_hash": "sha256:ff9d69faf89f0613a36bdd01e6530087ed636b653dfd057d49e2a8daeb4dc619",
    "manifest_revision": 3,
    "commit": "843ea73068ffc1b028cace72221582096c57d221",
    "tree": "cd84741588e051f450dd7e628eff5ff59aac38f3",
    "environment_fingerprint": "sha256:2351857a06bc4c6be343c1db6ab0ebed5e54eb81612bfd3109c7e0e83ed3fccc",
    "required_checks": [
     "npm-install",
     "npm-test"
    ],
    "recipes": [
     "npm-install",
     "npm-test"
    ],
    "checkout": {
     "kind": "luuna_worktree",
     "reason": "the checkout has 0 staged, 0 unstaged, 2 untracked and 0 conflicted paths outside .luuna/ (.opencode/, .pi/), so the checks ran in a temporary Luuna-owned worktree at 843ea73068ffc1b028cace72221582096c57d221; the checkout was not touched",
     "developer_changes": {
      "staged": 0,
      "unstaged": 0,
      "untracked": 2,
      "conflicted": 0,
      "paths": [
       ".opencode/",
       ".pi/"
      ],
      "truncated": false
     }
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 5,
   "timestamp": "2026-12-06T18:14:33.566Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "check.started",
   "payload": {
    "recipe_id": "npm-install",
    "command": [
     "npm",
     "install",
     "--ignore-scripts",
     "--no-audit",
     "--no-fund"
    ],
    "cwd": ".",
    "required": true,
    "timeout_seconds": 900
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 9,
   "timestamp": "2026-12-06T18:14:53.295Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "check.finished",
   "payload": {
    "result": {
     "schema_version": "0.1",
     "id": "283afbe2-f3b4-4206-a16e-65b62fe531ea",
     "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
     "repository_id": "pi-luuna-extension",
     "recipe_id": "npm-install",
     "candidate_hash": "sha256:ec146ce92fa778f36800d782ae8238a8e4a52a0299d3c9b515beeb0e88106fc6",
     "commit": "843ea73068ffc1b028cace72221582096c57d221",
     "environment_fingerprint": "sha256:d766ec60c3ab28f726c469777e32bb310017e23e1e5fe54888ae8497b58c16af",
     "command": [
      "npm",
      "install",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund"
     ],
     "status": "passed",
     "exit_code": 0,
     "artifact_refs": [
      "npm-install.stdout",
      "npm-install.stderr"
     ],
     "cwd": ".",
     "started_at": "2026-12-06T18:14:33.566Z",
     "finished_at": "2026-12-06T18:14:53.295Z",
     "artifact_hashes": {
      "npm-install.stderr": "sha256:9c06cf1a9709d4e19ec0a9b7488f4d9a8ea575baf77ab26cfe28e8c863cc376c",
      "npm-install.stdout": "sha256:138b53cf9aa831a03063837da41772c15aff82f8c6cda104d4043f88dad8f66e"
     }
    },
    "pid": 92008,
    "tool_version": "11.21.3",
    "reaped_descendants": [],
    "artifacts": [
     {
      "name": "stdout",
      "sha256": "sha256:138b53cf9aa831a03063837da41772c15aff82f8c6cda104d4043f88dad8f66e",
      "bytes": 27,
      "retained_bytes": 27,
      "truncated": false
     },
     {
      "name": "stderr",
      "sha256": "sha256:9c06cf1a9709d4e19ec0a9b7488f4d9a8ea575baf77ab26cfe28e8c863cc376c",
      "bytes": 93,
      "retained_bytes": 93,
      "truncated": false
     }
    ]
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 10,
   "timestamp": "2026-12-06T18:14:53.295Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "check.started",
   "payload": {
    "recipe_id": "npm-test",
    "command": [
     "npm",
     "test"
    ],
    "cwd": ".",
    "required": true,
    "timeout_seconds": 900
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 31,
   "timestamp": "2026-12-06T18:14:59.619Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "check.finished",
   "payload": {
    "result": {
     "schema_version": "0.1",
     "id": "b56bbc80-e459-474d-b28b-c14bcc527f59",
     "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
     "repository_id": "pi-luuna-extension",
     "recipe_id": "npm-test",
     "candidate_hash": "sha256:ec146ce92fa778f36800d782ae8238a8e4a52a0299d3c9b515beeb0e88106fc6",
     "commit": "843ea73068ffc1b028cace72221582096c57d221",
     "environment_fingerprint": "sha256:d766ec60c3ab28f726c469777e32bb310017e23e1e5fe54888ae8497b58c16af",
     "command": [
      "npm",
      "test"
     ],
     "status": "passed",
     "exit_code": 0,
     "artifact_refs": [
      "npm-test.stdout",
      "npm-test.stderr"
     ],
     "cwd": ".",
     "started_at": "2026-12-06T18:14:53.295Z",
     "finished_at": "2026-12-06T18:14:59.618Z",
     "artifact_hashes": {
      "npm-test.stderr": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "npm-test.stdout": "sha256:9424ce022677fb8c026542d3133055e2c00ee4e1290dac27047d02b945f83b24"
     }
    },
    "pid": 97156,
    "tool_version": "11.21.3",
    "reaped_descendants": [],
    "artifacts": [
     {
      "name": "stdout",
      "sha256": "sha256:9424ce022677fb8c026542d3133055e2c00ee4e1290dac27047d02b945f83b24",
      "bytes": 12425,
      "retained_bytes": 12425,
      "truncated": false
     },
     {
      "name": "stderr",
      "sha256": "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "bytes": 0,
      "retained_bytes": 0,
      "truncated": false
     }
    ]
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 32,
   "timestamp": "2026-12-06T18:14:59.881Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "baseline.finished",
   "payload": {
    "baseline_id": "05be242b-4881-4f56-bd1f-847480927178",
    "status": "passed",
    "reason": null,
    "results": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 33,
   "timestamp": "2026-12-06T18:15:05.879Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "baseline.worktree.removed",
   "payload": {
    "repository_id": "pi-luuna-extension",
    "path": "/home/dev/.luuna-data/baseline-worktrees/cba0ad6f-7658-435d-ad97-b1a1254fb3b0/pi-luuna-extension",
    "by": "baseline"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 34,
   "timestamp": "2026-12-06T18:15:05.879Z",
   "project_id": "pi-luuna-extension",
   "run_id": "cba0ad6f-7658-435d-ad97-b1a1254fb3b0",
   "type": "run.completed",
   "payload": {
    "reason": "every required check passed at the recorded commit in a temporary Luuna-owned worktree; the developer's checkout was not touched",
    "baseline_id": "05be242b-4881-4f56-bd1f-847480927178",
    "baseline_status": "passed",
    "state": "completed",
    "revision": 3
   }
  }
 ],
 "scoutingSettledEvents": [
  {
   "schema_version": "0.1",
   "sequence": 1,
   "timestamp": "2026-12-06T17:48:53.650Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "run.created",
   "payload": {
    "state": "queued"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 2,
   "timestamp": "2026-12-06T17:48:53.680Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.started",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "ticket_id": "ticket-153f4c95-4335-43a9-b7b1-1e871c23aa88",
    "ticket_revision": 1,
    "areas": [
     "code-paths",
     "expertise",
     "tests-checks"
    ],
    "budgets": {
     "scouts": 3,
     "cost_usd_micros": 15000000,
     "timeout_seconds": 3600,
     "max_tokens": 2000000
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 3,
   "timestamp": "2026-12-06T17:48:53.726Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "run.running",
   "payload": {
    "state": "running",
    "revision": 2
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 4,
   "timestamp": "2026-12-06T17:48:55.451Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "worktree.created",
   "payload": {
    "repository_id": "luuna",
    "base_commit": "e94c403257b9624c90bb4007cedd0482a1854f2d"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 8,
   "timestamp": "2026-12-06T17:48:55.505Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-code-paths",
    "pid": 47505,
    "pi_version": "1.8.0",
    "tools": [
     "read",
     "grep",
     "find",
     "ls"
    ],
    "omitted_tools": [],
    "sandbox": {
     "status": "on",
     "backend": "Seatbelt"
    },
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "provider_credentials": [
     "OpenAI OAuth (LUUNA_PI_AUTH_FILE)"
    ],
    "area": "code-paths"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 9,
   "timestamp": "2026-12-06T17:48:55.505Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-expertise",
    "pid": 47504,
    "pi_version": "1.8.0",
    "tools": [
     "read",
     "grep",
     "find",
     "ls"
    ],
    "omitted_tools": [],
    "sandbox": {
     "status": "on",
     "backend": "Seatbelt"
    },
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "provider_credentials": [
     "OpenAI OAuth (LUUNA_PI_AUTH_FILE)"
    ],
    "area": "expertise"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 10,
   "timestamp": "2026-12-06T17:48:55.505Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scout.started",
   "payload": {
    "scout_id": "scout-tests-checks",
    "pid": 47506,
    "pi_version": "1.8.0",
    "tools": [
     "read",
     "grep",
     "find",
     "ls"
    ],
    "omitted_tools": [],
    "sandbox": {
     "status": "on",
     "backend": "Seatbelt"
    },
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "provider_credentials": [
     "OpenAI OAuth (LUUNA_PI_AUTH_FILE)"
    ],
    "area": "tests-checks"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 97,
   "timestamp": "2026-12-06T17:50:01.929Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "area": "expertise",
    "state": "valid",
    "reason": null,
    "budget": null,
    "result_hash": "sha256:461545fd94fb85bc23056dd489c5fcc7b1e4eb98934d49a36221920b566c3698",
    "usage": {
     "elapsed_seconds": 67,
     "cost_usd_micros": 82765,
     "tokens": 104152,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 98,
   "timestamp": "2026-12-06T17:50:04.266Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "area": "code-paths",
    "state": "invalid",
    "reason": "proposal.paths[18] is not a relative path",
    "budget": null,
    "result_hash": null,
    "usage": {
     "elapsed_seconds": 69,
     "cost_usd_micros": 72108,
     "tokens": 87614,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 99,
   "timestamp": "2026-12-06T17:50:20.535Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.scout_finished",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "area": "tests-checks",
    "state": "valid",
    "reason": null,
    "budget": null,
    "result_hash": "sha256:60fd2b45471d6dadfb5953799ed12b2c79a7d1d4720e7fce459239c11ca7eb84",
    "usage": {
     "elapsed_seconds": 86,
     "cost_usd_micros": 134182,
     "tokens": 93786,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 100,
   "timestamp": "2026-12-06T17:50:21.865Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.plan_proposed",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "ticket_id": "ticket-153f4c95-4335-43a9-b7b1-1e871c23aa88",
    "plan_id": "plan-ticket-153f4c95-4335-43a9-b7b1-1e871c23aa88",
    "plan_revision": 1,
    "plan_hash": "sha256:57005e6fc2ee82ef8f6f6e3402b33b6db0d4308d6cb44b5fbd6bb3bfa8b2fd24"
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 101,
   "timestamp": "2026-12-06T17:50:22.050Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "scouting.settled",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "state": "settled",
    "reason": null,
    "plan_id": "plan-ticket-153f4c95-4335-43a9-b7b1-1e871c23aa88",
    "plan_hash": "sha256:57005e6fc2ee82ef8f6f6e3402b33b6db0d4308d6cb44b5fbd6bb3bfa8b2fd24",
    "approval": {
     "approved_by": "policy:39bc8ce8e6df",
     "policy_id": "luuna",
     "policy_hash": "sha256:39bc8ce8e6dfc052b3cf965d93cf8e9eeff5005d583384924803f8de451dca22",
     "rules": [
      {
       "rule": "repositories",
       "passed": true,
       "detail": "every repository of the plan is allowed"
      },
      {
       "rule": "allowed_paths",
       "passed": true,
       "detail": "every writer path is inside an allowed glob"
      }
     ]
    },
    "usage": {
     "elapsed_seconds": 222,
     "cost_usd_micros": 289055,
     "tokens": 285552,
     "cost_unreported": false
    }
   }
  },
  {
   "schema_version": "0.1",
   "sequence": 102,
   "timestamp": "2026-12-06T17:50:22.051Z",
   "project_id": "luuna",
   "run_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
   "type": "run.completed",
   "payload": {
    "scouting_id": "scouting-41965dbf-eec5-424b-8d6c-7fbc61f5601a",
    "state": "completed",
    "reason": null,
    "plan_id": "plan-ticket-153f4c95-4335-43a9-b7b1-1e871c23aa88",
    "plan_hash": "sha256:57005e6fc2ee82ef8f6f6e3402b33b6db0d4308d6cb44b5fbd6bb3bfa8b2fd24",
    "approval": {
     "approved_by": "policy:39bc8ce8e6df",
     "policy_id": "luuna",
     "policy_hash": "sha256:39bc8ce8e6dfc052b3cf965d93cf8e9eeff5005d583384924803f8de451dca22",
     "rules": [
      {
       "rule": "repositories",
       "passed": true,
       "detail": "every repository of the plan is allowed"
      },
      {
       "rule": "allowed_paths",
       "passed": true,
       "detail": "every writer path is inside an allowed glob"
      }
     ]
    },
    "usage": {
     "elapsed_seconds": 222,
     "cost_usd_micros": 289055,
     "tokens": 285552,
     "cost_unreported": false
    },
    "revision": 3
   }
  }
 ]
};
