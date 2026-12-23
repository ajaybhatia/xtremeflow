# Models and effort

Spend intelligence where a mistake is expensive and save it where the work is mechanical. Roles name a **tier**. This file maps tiers to models.

## Tiers

| Tier | For |
|---|---|
| **fast** | Searching, summarising, docs, mechanical edits |
| **workhorse** | Implementation, tests, E2E |
| **strong** | Review, security, design, debugging, the second fix cycle |
| **frontier** | Orchestrating Full-track or high-risk work, architecture, one-way doors |

The default tier and effort of each role are in the table in `references/orchestration.md`. A ticket's author runs on the ticket's, chosen at Plan by the work and approved at the Launch gate:

| Work | Tier, effort |
|---|---|
| Authentication, permissions, personal data, secrets, integrations | strong, high |
| An ordinary feature across layers | strong, medium |
| Screens over an existing API, tests of existing behaviour | workhorse, medium |
| Docs, wording, dependency bumps, lint fixes | fast or workhorse, low |

## Models by host

Verified on 2026-12-13. Model names change. The tier is the contract, so check the host's own list (`/model`, `agy models`, `opencode models`) and use its current equivalent.

| Tier | Claude Code | Antigravity | Codex |
|---|---|---|---|
| fast | `haiku` (Haiku 5.5) | Gemini 4 Hydrogen | `gpt-6-luna` |
| workhorse | `sonnet` (Sonnet 5.5) | Gemini 4 Carbon, or Hydrogen at high effort where the plan has no Carbon | `gpt-6.2-sol` |
| strong | `opus` (Opus 5.5) | Gemini 4 Neon, or Claude Opus 5.5 | `gpt-6.3-astra` |
| frontier | `fable` (Fable 5.2) | Gemini 4 Neon at extra effort | `gpt-6.3-astra` at `xhigh` |

| | Effort levels | Where to set model and effort |
|---|---|---|
| Claude Code | `low`, `medium`, `high`, `xhigh`, `max` | `model` and `effort` on the dispatch (`effort` from version 2.1.292), or in the agent file |
| Antigravity | `none`, `low`, `medium`, `high`, `xhigh`, `max` | `model: flash` or `pro` in the agent file; `--model` and `--effort` on the CLI |
| Codex | `low` to `xhigh`, and above on some models | `model` and `model_reasoning_effort` in the agent file, or both in the request that spawns the agent, by its documentation |
| OpenCode | Set by the provider | `model: <provider>/<model>` in the agent file. Map the tiers to that provider's small, medium and large models |

Activation writes the Claude Code aliases and the Codex ids from `assets/hosts.json` into the role agents it generates. For Antigravity it writes `flash` (fast, workhorse) or `pro` (strong, frontier) and no effort. For OpenCode it writes no model: every role runs on the session's model unless the human adds `model:` to the generated file, which the next activation overwrites.

## Rules

- **The ceiling comes first.** `.xtremeflow/brief.md` (Team limits) records the highest model and effort the team allows, if it has stated one. Every role stays within it, reviewers and the rises below included: use the highest allowed, and say so in the completion report.
- **Every dispatch passes model and effort**: the values the ticket records for its build, its reviews and its second fix cycle, and the role's where it records none. Where the host takes them only from the agent file, say at the Launch gate that the ticket's values cannot apply.
- **The reviewer is never weaker than the author.** A review on a lower tier than the implementation misses what the implementation got wrong. When the ceiling caps the reviewer, the author goes no higher than the reviewer. Nothing else lowers a reviewer or `xf-approver`; only mechanical work lowers another role.
- **A different model reviews better.** Where the host offers two model families, or a companion agent is mandated, review on the other one.
- **Escalate on the second fix cycle.** The same model with the same context will repeat the same mistake. Move the worker up one tier and give it every finding so far.
- **The reviewer of a light ticket does not go down with it.**
- **High risk moves every role default up one tier.**
- **You, the orchestrator, run on the session's model.** For a Full-track or high-risk initiative that should be strong or frontier. If it is not, say so at the Launch gate.
