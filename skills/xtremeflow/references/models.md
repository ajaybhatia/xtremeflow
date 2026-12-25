# Models and effort

Use the lowest model and effort that keep the quality. Roles name a **tier**. This file maps tiers to models.

| Work | Tier, effort |
|---|---|
| Docs, search, mechanical edits | fast, low |
| Building, QA, E2E, orchestrating, including most high-risk builds | workhorse, medium |
| Review at normal risk. QA and code review at high risk | workhorse, high |
| Security review at high or critical risk, design of a risky part | strong, high |
| QA and code review at critical risk, or once the ticket has failed a step twice | strong, high |
| Building what cannot be specified in advance: the ticket says why | strong, high |

The **frontier** tier, and effort above `high`, only when the human asks.

## Models by host

Verified on 2026-12-13; the Claude names on 2026-12-25. Model names change. The tier is the contract, so check the host's own list (`/model`, `agy models`, `opencode models`) and use its current equivalent.

| Tier | Claude Code | Antigravity | Codex |
|---|---|---|---|
| fast | `haiku` (Haiku 5.5) | Gemini 4 Hydrogen | `gpt-6-luna` |
| workhorse | `sonnet` (Sonnet 5.6) | Gemini 4 Carbon, or Hydrogen at high effort where the plan has no Carbon | `gpt-6.2-sol` |
| strong | `opus` (Opus 5.6) | Gemini 4 Neon, or Claude Opus 5.6 | `gpt-6.3-astra` |
| frontier | `fable` (Fable 5.2) | Gemini 4 Neon at extra effort | `gpt-6.3-astra` at `xhigh` |

| | Effort levels | Where to set model and effort |
|---|---|---|
| Claude Code | `low`, `medium`, `high`, `xhigh`, `max` | `model` and `effort` on the dispatch (`effort` from version 2.1.292), or in the agent file |
| Antigravity | `none`, `low`, `medium`, `high`, `xhigh`, `max` | `model: flash` or `pro` in the agent file; `--model` and `--effort` on the CLI |
| Codex | `low` to `xhigh`, and above on some models | `model` and `model_reasoning_effort` in the agent file, or both in the request that spawns the agent, by its documentation |
| OpenCode | Set by the provider | `model: <provider>/<model>` in the agent file. Map the tiers to that provider's small, medium and large models |

Activation writes the Claude Code aliases and the Codex ids from `assets/hosts.json` into the role agents it generates. For Antigravity it writes `flash` (fast, workhorse) or `pro` (strong, frontier) and no effort. For OpenCode it writes no model: every role runs on the session's model unless the human adds `model:` to the generated file, which the next activation overwrites.

## Rules

- **The ceiling comes first.** `.xtremeflow/brief.md` (Team limits) records the highest model and effort the team allows, if it has stated one. Every role stays within it: use the highest allowed, and say so in the completion report.
- **Every dispatch passes model and effort**: the ticket's for its build, reviews and second fix round, and the table's where it records none. Where the host takes them only from the agent file, say at the Launch gate that the ticket's values cannot apply, and ask the human to raise the files of `xf-reviewer` and `xf-qa` on critical risk, once a ticket has failed a step twice, or whenever the build runs on a stronger model than they name.
- **A review is never weaker than the build**, by the model that actually built it: this overrides the table, so a ticket built on the strong tier has its QA and code review there too. When the ceiling caps the reviewer, the builder goes no higher. Nothing lowers `xf-approver`.
- **A different model reviews better.** With two model families or a mandated companion agent, review on the other.
- **Failed once, the same model. Twice, one tier up**, with every finding so far.
- **You build on the session's model.** A ticket that needs a stronger one, and the design of a risky part, go to a subagent on it.
