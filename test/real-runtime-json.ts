/** Real `lu <verb> --json` answers captured read-only on 2026-12-06 (trimmed; paths and owner anonymized). */
export const REAL: Record<string, any> = {
 "health": {
  "status": "ok",
  "pi_version": "1.8.0",
  "pi_minimum_version": "1.3.0",
  "pi_version_status": "latest release; at least the minimum, checked on every run",
  "native_execution": true,
  "build_identity": "sha256:8aca80f1737bb787c177fa6373fb4b1bc08f53ddeeb3728374a22d72a4fc6212",
  "build_rustc": "1.90.0 (1159e78c4747b02ef996e55082b704c09b970588)",
  "build_rustc_sha256": "unknown",
  "build_rustc_wrapper": "none",
  "build_flags": "profile=debug opt-level=0 debug=true rustflags=none overrides=none config-overrides=none"
 },
 "home": {
  "projects": [
   {
    "id": "dev-owner-brain",
    "name": "dev-owner-brain",
    "revision": 4,
    "manifest_hash": "sha256:3fb608e8542d0c90c0b1bff58c843be28db914afc3fa18e81ded7ad8317558c3",
    "repositories": [
     {
      "repository_id": "dev-owner-brain",
      "local_path": "/home/dev/github/dev-owner-brain",
      "baseline": {
       "run_id": "4123fc27-6e5b-42dc-87d6-c36db8f90baa",
       "status": "passed",
       "manifest_revision": 4,
       "commit": "af2fa1ef698bc80a50aa6c1ed779641c03d969e2"
      },
      "prerequisite": null
     }
    ],
    "tickets": 6,
    "active_workflows": 1
   },
   {
    "id": "pi-luuna-extension",
    "name": "pi-luuna-extension",
    "revision": 1,
    "manifest_hash": "sha256:65247c152304581696a5fe8a0435e40731d96b398118d435449cab5eea519c55",
    "repositories": [
     {
      "repository_id": "pi-luuna-extension",
      "local_path": "/home/dev/github/luuna/pi-luuna-extension",
      "baseline": {
       "run_id": "11867cc9-b3f9-4889-bd5e-9d28047fb9b9",
       "status": "passed",
       "manifest_revision": 1,
       "commit": "843ea73068ffc1b028cace72221582096c57d221"
      },
      "prerequisite": null
     }
    ],
    "tickets": 0,
    "active_workflows": 0
   },
   {
    "id": "daily-workspace",
    "name": "daily-workspace",
    "revision": 1,
    "manifest_hash": "sha256:e7157288b522033556dc4a3a827d20c97e36e288e422a5999acddcaa3ffe7c98",
    "repositories": [
     {
      "repository_id": "app",
      "local_path": "/home/dev/github/misc/daily-workspace",
      "baseline": {
       "run_id": "da719685-abd9-4995-ba98-48a100dc9dd7",
       "status": "passed",
       "manifest_revision": 1,
       "commit": "bce91fcfe1efa4d4bfab18f09528570f1298e424"
      },
      "prerequisite": null
     }
    ],
    "tickets": 2,
    "active_workflows": 1
   },
   {
    "id": "dotfiles-mac",
    "name": "dotfiles-mac",
    "revision": 2,
    "manifest_hash": "sha256:ba641acf47eb6be79bf6b892cd39f9e349860b058ec4aa05ef0d6c8843a0a89d",
    "repositories": [
     {
      "repository_id": "dotfiles-mac",
      "local_path": "/home/dev/github/dotfiles-mac",
      "baseline": {
       "run_id": "11ec314d-d911-4949-9f01-c5219c11946a",
       "status": "passed",
       "manifest_revision": 2,
       "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281"
      },
      "prerequisite": null
     }
    ],
    "tickets": 3,
    "active_workflows": 0
   }
  ],
  "blockers": [],
  "dismissed": 0
 },
 "runList": [
  {
   "id": "workflow-cba856e5-c698-4684-8671-679b0db42739",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-adopted-75bba22c2e022ad3f8b945b436180434",
    "ticket_revision": 1,
    "plan_id": "plan-ticket-adopted-75bba22c2e022ad3f8b945b436180434",
    "plan_revision": 1
   },
   "created_at": "2026-12-06T17:02:17.459Z",
   "updated_at": "2026-12-06T17:02:17.459Z"
  },
  {
   "id": "scouting-0765ff60-2a9e-47d0-acd4-b996ba96449f",
   "project_id": "luuna",
   "state": "running",
   "revision": 2,
   "metadata": {
    "kind": "scouting",
    "ticket_id": "ticket-adopted-914d66afdad0bf235638940f949aae95",
    "ticket_revision": 1,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "scouts": 3
   },
   "created_at": "2026-12-06T17:01:50.953Z",
   "updated_at": "2026-12-06T17:01:50.971Z"
  },
  {
   "id": "workflow-19ee61e7-d051-4737-b016-be418f1a0cf9",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-adopted-53b35ab1e42b9bf6ab5350f0875052bc",
    "ticket_revision": 1,
    "plan_id": "plan-ticket-adopted-53b35ab1e42b9bf6ab5350f0875052bc",
    "plan_revision": 1
   },
   "created_at": "2026-12-06T17:00:59.976Z",
   "updated_at": "2026-12-06T17:00:59.976Z"
  },
  {
   "id": "scouting-5d24bd46-d96f-446b-8bb1-77dfe25efcbc",
   "project_id": "luuna",
   "state": "completed",
   "revision": 3,
   "metadata": {
    "kind": "scouting",
    "ticket_id": "ticket-adopted-75bba22c2e022ad3f8b945b436180434",
    "ticket_revision": 1,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "scouts": 3
   },
   "created_at": "2026-12-06T17:00:59.865Z",
   "updated_at": "2026-12-06T17:02:17.515Z"
  },
  {
   "id": "workflow-516d76c4-27f7-4482-aa05-bf3e8daca4f4",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-a1b22872-f500-4f8a-a41d-4dac2ab30ba7",
    "ticket_revision": 1,
    "plan_id": "plan-ticket-a1b22872-f500-4f8a-a41d-4dac2ab30ba7",
    "plan_revision": 1
   },
   "created_at": "2026-12-06T17:00:24.648Z",
   "updated_at": "2026-12-06T17:00:24.648Z"
  },
  {
   "id": "scouting-fb846048-002d-4383-873a-67963921ad70",
   "project_id": "luuna",
   "state": "completed",
   "revision": 3,
   "metadata": {
    "kind": "scouting",
    "ticket_id": "ticket-adopted-53b35ab1e42b9bf6ab5350f0875052bc",
    "ticket_revision": 1,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "scouts": 3
   },
   "created_at": "2026-12-06T16:59:41.870Z",
   "updated_at": "2026-12-06T17:01:00.034Z"
  },
  {
   "id": "workflow-150f24ad-ef61-45d3-91ba-9d8145d51931",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-adopted-53257907d22fc334b247345e25e08c41",
    "ticket_revision": 2,
    "plan_id": "plan-ticket-adopted-53257907d22fc334b247345e25e08c41",
    "plan_revision": 3
   },
   "created_at": "2026-12-06T16:59:22.437Z",
   "updated_at": "2026-12-06T16:59:22.437Z"
  },
  {
   "id": "workflow-64f15c5b-f578-420e-972d-848a9a3a6052",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-adopted-b03634386e54b48d39a80cdc629ab9f5",
    "ticket_revision": 1,
    "plan_id": "plan-ticket-adopted-b03634386e54b48d39a80cdc629ab9f5",
    "plan_revision": 2
   },
   "created_at": "2026-12-06T16:58:51.764Z",
   "updated_at": "2026-12-06T16:58:51.764Z"
  },
  {
   "id": "scouting-d971891b-9d03-4a45-a933-28d960a7012c",
   "project_id": "luuna",
   "state": "completed",
   "revision": 3,
   "metadata": {
    "kind": "scouting",
    "ticket_id": "ticket-a1b22872-f500-4f8a-a41d-4dac2ab30ba7",
    "ticket_revision": 1,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "scouts": 3
   },
   "created_at": "2026-12-06T16:58:49.506Z",
   "updated_at": "2026-12-06T17:00:24.737Z"
  },
  {
   "id": "d8da91c0-ce5c-4ef7-9585-985e5473d129",
   "project_id": "luuna",
   "state": "running",
   "revision": 2,
   "metadata": {
    "kind": "baseline",
    "project_id": "luuna",
    "repository_id": "luuna",
    "manifest_revision": 3,
    "manifest_hash": "sha256:3c221a7972b2b5039ce3e981ef713a0dd353239e051855ea13bdbd797169d5b6",
    "recipes": [
     "npm-ci",
     "cargo-test",
     "npm-test",
     "architecture-contracts",
     "cargo-fmt",
     "api-client-tests"
    ],
    "required_checks": [
     "npm-ci",
     "cargo-test",
     "npm-test",
     "architecture-contracts",
     "cargo-fmt",
     "api-client-tests"
    ],
    "include_optional": false
   },
   "created_at": "2026-12-06T16:58:27.121Z",
   "updated_at": "2026-12-06T16:58:27.122Z"
  },
  {
   "id": "workflow-05549ea4-e058-482c-825c-4214637829c9",
   "project_id": "luuna",
   "state": "plan_ready",
   "revision": 3,
   "metadata": {
    "kind": "workflow",
    "ticket_id": "ticket-adopted-44b52bdf083c2a33b9954375e6f6e23c",
    "ticket_revision": 1,
    "plan_id": "plan-ticket-adopted-44b52bdf083c2a33b9954375e6f6e23c",
    "plan_revision": 3
   },
   "created_at": "2026-12-06T16:58:06.528Z",
   "updated_at": "2026-12-06T16:58:06.529Z"
  },
  {
   "id": "scouting-40cd457b-a448-4335-82e0-3220506e743a",
   "project_id": "luuna",
   "state": "completed",
   "revision": 3,
   "metadata": {
    "kind": "scouting",
    "ticket_id": "ticket-adopted-53257907d22fc334b247345e25e08c41",
    "ticket_revision": 2,
    "provider": "openai",
    "model": "gpt-6.1-sol",
    "scouts": 3
   },
   "created_at": "2026-12-06T16:57:44.995Z",
   "updated_at": "2026-12-06T16:59:22.556Z"
  }
 ],
 "runShow": {
  "id": "workflow-1f282f69-ebfb-46c7-affd-869454f842e8",
  "project_id": "dotfiles-mac",
  "state": "reviewed",
  "revision": 9,
  "metadata": {
   "kind": "workflow",
   "ticket_id": "ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
   "ticket_revision": 1,
   "plan_id": "plan-ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
   "plan_revision": 4
  },
  "created_at": "2026-12-06T15:34:55.523Z",
  "updated_at": "2026-12-06T15:36:53.104Z"
 },
 "baselines": [
  {
   "id": "a1c44c29-2e3f-4267-8d42-64d33b003052",
   "run_id": "11ec314d-d911-4949-9f01-c5219c11946a",
   "project_id": "dotfiles-mac",
   "manifest_revision": 2,
   "identity": {
    "manifest_hash": "sha256:ba641acf47eb6be79bf6b892cd39f9e349860b058ec4aa05ef0d6c8843a0a89d",
    "repository_id": "dotfiles-mac",
    "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
    "tree": "a6b5392c41ebaac926253f68e309d328b7123719"
   },
   "environment_fingerprint": "sha256:7be92adbdf823f9f5371e68b13deeb6486e741c8db979aab7333e3e51a350adc",
   "status": "passed",
   "required_checks": [
    "shortcuts-data",
    "agent-workspace",
    "daily-note",
    "voice-daily",
    "file-manager",
    "rex",
    "opencode-attention",
    "yazi-sessions"
   ],
   "results": [
    {
     "recipe_id": "shortcuts-data",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:33:59.887Z"
    },
    {
     "recipe_id": "agent-workspace",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:00.028Z"
    },
    {
     "recipe_id": "daily-note",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:00.853Z"
    },
    {
     "recipe_id": "voice-daily",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:01.693Z"
    },
    {
     "recipe_id": "file-manager",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:01.749Z"
    },
    {
     "recipe_id": "rex",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:01.808Z"
    },
    {
     "recipe_id": "opencode-attention",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:02.219Z"
    },
    {
     "recipe_id": "yazi-sessions",
     "status": "passed",
     "exit_code": 0,
     "commit": "7e83c2840ef6411b1488b316d72e1574ce02d281",
     "candidate_hash": "sha256:d50e4f6038849a3245a9cca6155bd4a62e449e935df99c9036e006b6923dbf67",
     "finished_at": "2026-12-06T15:34:02.556Z"
    }
   ],
   "started_at": "2026-12-06T15:33:59.847Z",
   "finished_at": "2026-12-06T15:34:02.603Z",
   "checkout": {
    "kind": "developer_checkout",
    "reason": "the checkout had no changes outside .luuna/, so the checks ran in it"
   }
  },
  {
   "id": "8db21065-b0f3-48cf-8b8f-e3b1db5cc165",
   "run_id": "b9d949f2-63a7-4d79-a809-84537f4f7467",
   "project_id": "dotfiles-mac",
   "manifest_revision": 2,
   "identity": {
    "manifest_hash": "sha256:ba641acf47eb6be79bf6b892cd39f9e349860b058ec4aa05ef0d6c8843a0a89d",
    "repository_id": "dotfiles-mac",
    "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
    "tree": "65dc70f71d1f2d825cbaa064105c02684a3c49c8"
   },
   "environment_fingerprint": "sha256:7be92adbdf823f9f5371e68b13deeb6486e741c8db979aab7333e3e51a350adc",
   "status": "passed",
   "required_checks": [
    "shortcuts-data",
    "agent-workspace",
    "daily-note",
    "voice-daily",
    "file-manager",
    "rex",
    "opencode-attention",
    "yazi-sessions"
   ],
   "results": [
    {
     "recipe_id": "shortcuts-data",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:04.496Z"
    },
    {
     "recipe_id": "agent-workspace",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:04.705Z"
    },
    {
     "recipe_id": "daily-note",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:06.299Z"
    },
    {
     "recipe_id": "voice-daily",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:07.182Z"
    },
    {
     "recipe_id": "file-manager",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:07.191Z"
    },
    {
     "recipe_id": "rex",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:07.211Z"
    },
    {
     "recipe_id": "opencode-attention",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:08.076Z"
    },
    {
     "recipe_id": "yazi-sessions",
     "status": "passed",
     "exit_code": 0,
     "commit": "a71def28dfc514c2cc794f9356977cda091c8ec8",
     "candidate_hash": "sha256:456250985434ddff6b2d1357658fc94e2b1660c6e72b4f517aabf3ea0a826620",
     "finished_at": "2026-12-05T15:48:09.086Z"
    }
   ],
   "started_at": "2026-12-05T15:48:04.439Z",
   "finished_at": "2026-12-05T15:48:09.219Z",
   "checkout": {
    "kind": "developer_checkout",
    "reason": "the checkout had no changes outside .luuna/, so the checks ran in it"
   }
  },
  {
   "id": "5a1db7cc-9aa7-4ae5-ae78-437aee9d06c3",
   "run_id": "160cf68f-2044-49d5-be4c-6c8231d65580",
   "project_id": "dotfiles-mac",
   "manifest_revision": 1,
   "identity": {
    "manifest_hash": "sha256:41b0945db8b61176eace9ff3424ac46b01f82e38fb0041aa1e203a4c682c1bcb",
    "repository_id": "dotfiles-mac",
    "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
    "tree": "6042dda7e338d1f85df98e7d0915f769e13369f7"
   },
   "environment_fingerprint": "sha256:7be92adbdf823f9f5371e68b13deeb6486e741c8db979aab7333e3e51a350adc",
   "status": "passed",
   "required_checks": [
    "shortcuts-data",
    "agent-workspace",
    "daily-note",
    "voice-daily",
    "file-manager",
    "rex"
   ],
   "results": [
    {
     "recipe_id": "shortcuts-data",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:26.961Z"
    },
    {
     "recipe_id": "agent-workspace",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:27.066Z"
    },
    {
     "recipe_id": "daily-note",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:27.821Z"
    },
    {
     "recipe_id": "voice-daily",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:28.654Z"
    },
    {
     "recipe_id": "file-manager",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:28.665Z"
    },
    {
     "recipe_id": "rex",
     "status": "passed",
     "exit_code": 0,
     "commit": "067fbd74f5be787bbce96e27a44de6148afbe638",
     "candidate_hash": "sha256:fe72abfbecb14fc867bb7ea08f02266656b1c32f6ae34d6183d56e678661722b",
     "finished_at": "2026-12-05T15:07:28.678Z"
    }
   ],
   "started_at": "2026-12-05T15:07:26.907Z",
   "finished_at": "2026-12-05T15:07:28.806Z",
   "checkout": {
    "kind": "luuna_worktree",
    "reason": "the checkout has 28 staged, 0 unstaged, 1 untracked and 0 conflicted paths outside .luuna/ (.agents/skills/do-teams/SKILL.md, .agents/skills/init-do-team/SKILL.md, .agents/skills/init-do-team/assets/agents/lu-analyst.md, .agents/skills/init-do-team/assets/agents/lu-builder.md, .agents/skills/init-do-team/assets/do-teams/SKILL.md, and more), so the checks ran in a temporary Luuna-owned worktree at 067fbd74f5be787bbce96e27a44de6148afbe638; the checkout was not touched",
    "developer_changes": {
     "staged": 28,
     "unstaged": 0,
     "untracked": 1,
     "conflicted": 0,
     "paths": [
      ".agents/skills/do-teams/SKILL.md",
      ".agents/skills/init-do-team/SKILL.md",
      ".agents/skills/init-do-team/assets/agents/lu-analyst.md",
      ".agents/skills/init-do-team/assets/agents/lu-builder.md",
      ".agents/skills/init-do-team/assets/do-teams/SKILL.md",
      ".agents/skills/init-do-team/references/claude-code-teams.md",
      ".agents/skills/init-do-team/references/lu-setup.md",
      ".agents/skills/init-do-team/references/tailoring.md",
      ".agents/skills/init-do-team/scripts/doteam.py",
      ".claude/settings.json",
      ".claude/skills/do-teams/SKILL.md",
      "README.md",
      "docs/keyboard-shortcuts/claude.md",
      "docs/keyboard-shortcuts/kitty.md",
      "docs/keyboard-shortcuts/scripts.md",
      "docs/keyboard-shortcuts/yabai.md",
      "docs/keyboard-shortcuts/yazi.md",
      "hammerspoon/shortcuts/yabai.json",
      "hammerspoon/shortcuts/yazi.json",
      "neovim/neobean/lazy-lock.json",
      "scripts/macos/mac/agents/README.md",
      "scripts/macos/mac/agents/session_rows.py",
      "scripts/tests/test_agent_workspace.py",
      "scripts/tests/test_yazi_sessions.py",
      "yabai/README.md",
      "yabai/yabai_env.sh",
      "yabai/yabairc",
      "yazi/keymap.toml",
      ".pi/prompts/"
     ],
     "truncated": false
    }
   }
  }
 ],
 "policyNone": {
  "project_id": "pi-luuna-extension",
  "revision": 0,
  "hash": null,
  "policy": null,
  "acknowledged_by": null,
  "updated_at": null
 },
 "policy": {
  "project_id": "luuna",
  "revision": 3,
  "hash": "sha256:39bc8ce8e6dfc052b3cf965d93cf8e9eeff5005d583384924803f8de451dca22",
  "policy": {
   "schema": "luuna-approval-policy/1",
   "repositories": [
    "luuna"
   ],
   "allowed_paths": [
    "**"
   ],
   "forbidden_paths": [
    ".github/**"
   ],
   "max_cost_usd": 1000,
   "max_attempts": 10,
   "max_workers": 4,
   "max_repairs": 10,
   "forbid": [
    "ci"
   ],
   "require_passing_baseline": true,
   "expires_at": "2027-01-06T00:00:00Z"
  },
  "acknowledged_by": "dev-owner",
  "updated_at": "2026-12-06T16:57:36.859Z"
 },
 "planShow": {
  "schema_version": "0.1",
  "canonicalization": "luuna-json-v1",
  "id": "plan-ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
  "revision": 4,
  "project_id": "dotfiles-mac",
  "ticket_id": "ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
  "ticket_revision": 1,
  "manifest_hash": "sha256:ba641acf47eb6be79bf6b892cd39f9e349860b058ec4aa05ef0d6c8843a0a89d",
  "base_commits": {
   "dotfiles-mac": "7e83c2840ef6411b1488b316d72e1574ce02d281"
  },
  "candidate_hash": null,
  "permissions": {
   "repositories": {
    "dotfiles-mac": [
     "README.md",
     "rex/readme.md",
     "rex/tests/rex_test.lua"
    ]
   },
   "operations": [
    "read",
    "write"
   ]
  },
  "tasks": [
   {
    "id": "implement",
    "repository_id": "dotfiles-mac",
    "role": "implementer",
    "depends_on": [],
    "paths": [
     "README.md",
     "rex/readme.md",
     "rex/tests/rex_test.lua"
    ],
    "operations": [
     "read",
     "write"
    ],
    "acceptance_criteria": [
     "Running the documented command from a detached worktree loads Rex modules from that worktree.",
     "The test does not require an existing $HOME/github/dotfiles-mac checkout.",
     "Preserve the inert Rex mock and no-server behavior.",
     "Resolve the selected repository root from the test script location or a documented explicit root argument, rather than HOME/github/dotfiles-mac."
    ],
    "execution_profile": "native"
   }
  ],
  "required_checks": [
   {
    "id": "shortcuts-data",
    "repository_id": "dotfiles-mac",
    "executable": "python3",
    "args": [
     "hammerspoon/tests/shortcuts_data_test.py"
    ],
    "cwd": ".",
    "timeout_seconds": 300,
    "required": true,
    "capabilities": [],
    "execution_profile": "native"
   },
   {
    "id": "agent-workspace",
    "repository_id": "dotfiles-mac",
    "executable": "python3",
    "args": [
     "-B",
     "scripts/tests/test_agent_workspace.py"
    ],
    "cwd": ".",
    "timeout_seconds": 300,
    "required": true,
    "capabilities": [],
    "execution_profile": "native"
   },
   {
    "id": "daily-note",
    "repository_id": "dotfiles-mac",
    "executable": "python3",
    "args": [
     "-B",
     "scripts/tests/test_daily_note.py"
    ],
    "cwd": ".",
    "timeout_seconds": 300,
    "required": true,
    "capabilities": [],
    "execution_profile": "native"
   }
  ],
  "budgets": {
   "max_workers": 1,
   "max_attempts": 3,
   "timeout_seconds": 3600,
   "cost_usd_micros": 4000000
  },
  "hash": "sha256:61a5843109f43b34196f6eb6f187c6b766e78c99a615c29b77429035f43a3988"
 },
 "scouting": {
  "id": "scouting-b29953bf-018b-4dcc-b51c-015996fb27b3",
  "ticket_id": "ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
  "project_id": "dotfiles-mac",
  "ticket_revision": 1,
  "state": "settled",
  "scouts": [
   {
    "area": "code-paths",
    "state": "valid",
    "result_hash": "sha256:654cf746222d731672dffc1d6cc5ee9a5fda1fa04013614ea83af4989f0c74e5"
   },
   {
    "area": "expertise",
    "state": "valid",
    "result_hash": "sha256:c210899fe917709e390b31c19f425244710e719b022a3e3afe3a3d01ca6a7262"
   },
   {
    "area": "tests-checks",
    "state": "valid",
    "result_hash": "sha256:a694785aee1240b085a53f415dfd1a186a348b1902cda771d819367aff4e1228"
   }
  ],
  "usage": {
   "cost_usd": 0.199969,
   "tokens": 162726
  },
  "created_at": "2026-12-06T15:33:59.877Z",
  "updated_at": "2026-12-06T15:34:55.554Z",
  "plan_id": "plan-ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
  "plan_hash": "sha256:61a5843109f43b34196f6eb6f187c6b766e78c99a615c29b77429035f43a3988"
 },
 "publication": {
  "schema_version": "0.1",
  "run_id": "workflow-1f282f69-ebfb-46c7-affd-869454f842e8",
  "project_id": "dotfiles-mac",
  "ticket_id": "ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
  "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
  "idempotency_key": "hands-off-605cf47e2b6e43f6cc205542d1a8ce7c",
  "publication_state": "pr_open",
  "repositories": {
   "dotfiles-mac": {
    "branch": "luuna/ticket-5baaf922-14b0-482c-b2ee-1970ebafe615/605cf47e2b6e",
    "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
    "remote": "git@github.com:dev-owner/dotfiles-mac.git",
    "owner": "dev-owner",
    "repo": "dotfiles-mac",
    "base_branch": "main",
    "push": "done",
    "pull_request_step": "done",
    "pull_request": {
     "number": 1,
     "url": "https://github.com/dev-owner/dotfiles-mac/pull/1"
    },
    "ci": {
     "state": "unknown",
     "observed_at": "2026-12-06T17:02:48.214Z",
     "checks": [],
     "reason": "no checks or statuses are reported for the pull request head"
    },
    "merge": {
     "merged": false,
     "observed_at": "2026-12-06T17:02:48.214Z"
    }
   }
  },
  "created_at": "2026-12-06T15:36:53.251Z",
  "updated_at": "2026-12-06T17:02:49.063Z",
  "observed_at": "2026-12-06T17:02:48.214Z",
  "contract": {
   "schema_version": "0.1",
   "ticket_id": "ticket-5baaf922-14b0-482c-b2ee-1970ebafe615",
   "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
   "per_repository_branch": {
    "dotfiles-mac": "luuna/ticket-5baaf922-14b0-482c-b2ee-1970ebafe615/605cf47e2b6e"
   },
   "pull_request_urls": {
    "dotfiles-mac": "https://github.com/dev-owner/dotfiles-mac/pull/1"
   },
   "publication_state": "pr_open"
  },
  "active": false
 },
 "candidate": {
  "evidence": {
   "candidate": {
    "schema_version": "0.1",
    "id": "candidate-8256a609-2b93-4f06-b3aa-79a5e956d8a5",
    "revision": 1,
    "plan_hash": "sha256:61a5843109f43b34196f6eb6f187c6b766e78c99a615c29b77429035f43a3988",
    "repository_commits": {
     "dotfiles-mac": "21b3ca474b74c55ad7b401e98b4c98e190887cab"
    },
    "dependency_bindings": {},
    "hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f"
   },
   "run_id": "workflow-1f282f69-ebfb-46c7-affd-869454f842e8",
   "implementer_session": "attempt-ec103fec-8ebb-4870-9a12-4b3d1ca48dde",
   "repository_trees": {
    "dotfiles-mac": "a0b42cc8bf9a05264770f07993c2f6d0435dd303"
   },
   "status": "reviewed",
   "validation_generation": 1,
   "results": [
    {
     "recipe_id": "shortcuts-data",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:25.739Z"
    },
    {
     "recipe_id": "agent-workspace",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:25.845Z"
    },
    {
     "recipe_id": "daily-note",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:26.520Z"
    },
    {
     "recipe_id": "voice-daily",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:27.428Z"
    },
    {
     "recipe_id": "file-manager",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:27.472Z"
    },
    {
     "recipe_id": "rex",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:27.514Z"
    },
    {
     "recipe_id": "opencode-attention",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:28.098Z"
    },
    {
     "recipe_id": "yazi-sessions",
     "status": "passed",
     "exit_code": 0,
     "commit": "21b3ca474b74c55ad7b401e98b4c98e190887cab",
     "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
     "finished_at": "2026-12-06T15:36:28.439Z"
    }
   ],
   "review": {
    "schema_version": "0.1",
    "id": "review-282df794-52f0-480e-8580-b8e8e3b3f87d",
    "candidate_hash": "sha256:605cf47e2b6e43f6cc205542d1a8ce7c3ea3ffaaa2e72b15f5b6714466028d8f",
    "reviewer_session": "review-282df794-52f0-480e-8580-b8e8e3b3f87d",
    "findings": [],
    "verdict": "passed",
    "evidence": [
     "Reviewed both changed files: rex/tests/rex_test.lua and rex/readme.md. No production modules, configuration, fixtures, deployment scripts or Git presentation settings are changed."
    ]
   },
   "elapsed_seconds": 28,
   "cost_usd_micros": 28083,
   "stage_started_at": null,
   "stage_start_elapsed_seconds": 3,
   "started_at": "2026-12-06T15:36:25.551Z",
   "finished_at": "2026-12-06T15:36:53.104Z"
  },
  "dependency_overrides": [],
  "tasks": [],
  "active": false,
  "validate_allowed": false,
  "repair_allowed": false,
  "revalidate_allowed": false,
  "decision_reasons": {
   "validate": "candidate validation is already active or cannot be resumed",
   "repair": "workflow is not awaiting candidate repair",
   "revalidate": "candidate is not a failed candidate awaiting a fresh validation"
  },
  "usage": {
   "attempts": 1,
   "max_attempts": 3,
   "elapsed_seconds": 85,
   "timeout_seconds": 3600,
   "cost_usd_micros": 68994,
   "cost_budget_usd_micros": 4000000,
   "cost_unreported": false,
   "repairs": 0,
   "max_repairs": 2
  },
  "prerequisite": null
 }
};
