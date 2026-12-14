# XtremeFlow

[![CI](https://github.com/ajaybhatia/xtremeflow/actions/workflows/ci.yml/badge.svg)](https://github.com/ajaybhatia/xtremeflow/actions/workflows/ci.yml)
[![skills.sh](https://skills.sh/b/ajaybhatia/xtremeflow)](https://skills.sh/ajaybhatia/xtremeflow)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

XtremeFlow is an engineering harness for coding agents, packaged as a skill. It makes an agent work the way a principal engineer runs a small team: agree the plan with you, get one approval, then deliver the tickets on its own with separate agents for building, testing and review, and stop only when a decision is really yours.

It has been run on Claude Code, Antigravity and OpenCode. Codex support is written from its documentation and has not been run yet. Any other agent that reads `AGENTS.md` gets the workflow without the role agents. It keeps tickets and pull requests in the tracker you already use.

## Why

Left alone, a coding agent tends to start typing before the problem is understood, mark its own work as done, and tell you the tests pass without having run them. Asking it to "be careful" does not change that. XtremeFlow changes it with three things:

- **A plan you approve once.** The agent shapes the work with you, then asks for one approval that covers the plan and exactly which outward actions it may take: commit, push, open a pull request, write to the tracker.
- **A loop that runs without you.** After that approval the agent works through the tickets by itself. A separate agent with a fresh context reviews each change; on an agent without subagents, it is a second, cold pass. You get one line per finished ticket.
- **Evidence instead of claims.** Every check is run through a small tool that records the command, the exit code and the commit. A ticket cannot be accepted without a passing record, and that record is posted on the ticket.

## How it works

```mermaid
flowchart LR
    A[Request] --> B{Triage}
    B -->|Quick| C[Change, verify, report]
    B -->|Standard| D[Short plan]
    B -->|Full| E[Discover, specify, design, plan]
    D --> F([Launch gate])
    E --> F
    F --> G[Deliver loop]
    G -->|per ticket| H[Build] --> I[Verify] --> J[Review] --> K[Accept]
    K --> G
    G --> L([Ship gate])
    L --> M[Merge and close]
```

**Triage** sizes the process to the task. A typo is fixed, checked and reported, with no ceremony. A bug fix gets a short plan. A new feature gets a specification, a design and a ticket plan.

**The launch gate** is the one approval before delivery. You see what will be built, in what order, how each ticket will be proven, and the permissions the agent is asking for.

**The deliver loop** then runs on its own. For each ticket: an implementer builds it on a work branch (its own when tickets run in parallel), the orchestrator reads the diff and records every check, a reviewer who did not write the code reviews it, findings go back for a fix, and the ticket is accepted only on passing evidence. Tickets that touch different files run in parallel.

**Gates** are where it stops and asks. There are ten kinds, and each one is a decision that belongs to a person:

| Gate | It stops when |
|---|---|
| launch, ship | Delivery is about to begin; the work is ready to merge |
| scope, design | The work no longer fits the plan; a costly decision the design did not cover |
| one-way door | Something irreversible: deleting data, changing a public API, adding a dependency |
| security, quality | A serious finding would be accepted instead of fixed; a ticket keeps failing review |
| spend, outward, production | Money, an action you did not approve, or anything that touches production |

The agent keeps working on everything a gate does not block, and never treats silence as a yes.

## Install

You need Node.js 20 or later and git.

### With the skills CLI

```sh
npx skills add ajaybhatia/xtremeflow
```

This puts the skill in `.agents/skills/xtremeflow`, where Antigravity, Codex and OpenCode find it, and links it into `.claude/skills` for Claude Code. Add `-g` to install it for every project.

### As a Claude Code plugin

```text
/plugin install xtremeflow --marketplace ajaybhatia/xtremeflow
```

If your Claude Code does not know `--marketplace`, use two steps: `/plugin marketplace add ajaybhatia/xtremeflow`, then `/plugin install xtremeflow@xtremeflow`.

The plugin brings the skill, the five role agents and the hooks.

### Make agents use it without being asked

```sh
node .agents/skills/xtremeflow/scripts/activate.mjs
```

This adds a short block to `AGENTS.md` that tells any agent to load the skill before software work. If the repository uses Claude Code or Gemini CLI, it also bridges `CLAUDE.md` and `GEMINI.md` to it. Your own content in those files is left alone.

To also install the role agents and the hooks for the agents you use:

```sh
node .agents/skills/xtremeflow/scripts/activate.mjs --host claude,antigravity,codex,opencode
```

`--dry-run` shows what would change. `--remove` takes everything out again.

The path above is where the skills CLI puts a project install. With `-g` it is `~/.agents/skills/xtremeflow/`. The hooks that `--host` writes point at the installed skill. After a project install, commit `.agents/skills/xtremeflow` or have each teammate install it. After a global install the hooks hold a path into your home directory, so keep those hook files out of the repository.

If you installed only the Claude Code plugin, Claude Code needs none of this: the plugin's hooks already load the skill. To add the `AGENTS.md` block for other agents, ask Claude Code to "activate XtremeFlow in this repository". It runs the same script from the plugin's own folder.

## What using it looks like

A small request stays small. This is a real run in a test project, from the one-line prompt "The add function in math.js should be called sum. Rename it." The agent loaded the skill by itself, chose the Quick track, and answered:

> I renamed `add` to `sum` in `math.js` and updated the import and calls in `app.js` and `math.test.js`. `npm test` passes (1 of 1), and no references to `add` remain in those three files. I didn't run `app.js` itself, and nothing is committed.

A feature goes like this:

1. The agent reads the code, then asks you the questions the code cannot answer, each with its own recommendation.
2. It writes a short specification and design, and breaks the work into tickets.
3. It shows you the launch package. You approve it, or change it.
4. It delivers. You see a line per ticket:

   ```text
   [xf] T-03 accepted (4/9): rate limiter. Checks: lint, unit, integration pass. Review: approved after 1 fix cycle, 2 improvements applied. Next: T-04 and T-06 in progress.
   ```

5. If something needs your decision, it asks one clear question with options and its recommendation, and carries on with whatever that question does not block.
6. At the end it shows you the pull request, the evidence for each ticket, and what it did not do. You decide whether it merges.

If the session ends in the middle, the next one picks up from the saved state.

## Evidence on every ticket

When a ticket is accepted, the agent posts a comment on it with the acceptance criteria ticked, the checks that ran, and the review result:

```text
| Check       | Command                  | Result | Time  | Commit  |
|-------------|--------------------------|--------|-------|---------|
| lint        | `npm run lint`           | pass   | 3.1s  | a1b2c3d |
| unit        | `npm test`               | pass   | 12.4s | a1b2c3d |
| integration | `npm run test:int`       | pass   | 41.0s | a1b2c3d |
```

QA tickets add a table that maps every acceptance criterion to the tests that prove it. E2E tickets add the journeys that were run, with a screenshot of each outcome and the trace of any failure. Anything that could not be verified is listed under its own heading instead of being left out.

## Code review that improves the code

The reviewer is a separate agent with a fresh context and no access to the author's reasoning. It returns two things: defects that block the change, each with the input that triggers it, and improvements with the replacement code written out. "Consider refactoring" is not accepted as a review comment. The orchestrator has to rule on every item, and the default for an improvement that removes code is to apply it.

The bar the code is held to is in [`references/craft.md`](skills/xtremeflow/references/craft.md): the smallest change that meets the criteria, in the style of the code around it, with a list of the padding that gets cut on sight.

## Works with

| Agent | Skill | Role agents | Loop guard | Checked |
|---|---|---|---|---|
| Claude Code | yes | yes | yes | Run live on 2.1.346: the skill loads on its own, the agents load, the hooks fire |
| Antigravity | yes | yes | yes | Run live on 1.5.30: the skill loads on its own, the agents load, the hooks fire |
| OpenCode | yes | yes | no hook available | Agents load on 2.4.1, with edit denied for the review roles |
| Codex | untested | untested | untested | Written from the documentation. Not run |
| Cursor, Copilot, Gemini CLI, Windsurf, Cline and others | through `AGENTS.md` | no | no | Not run. Roles run as generic subagents, or one after another |

**Trackers:** GitHub and Azure DevOps commands were checked against the installed CLIs. GitLab, Jira, Bitbucket and Linear are written from their documentation. With no tracker, tickets are kept as files and the evidence goes into the pull request.

**Models:** roles ask for a tier, not a model: fast for docs and searching, workhorse for building, strong for review and security, frontier for orchestrating hard work. [`references/models.md`](skills/xtremeflow/references/models.md) maps the tiers to current models on each agent. A ticket that fails review twice is retried on a stronger model.

## The `xf` tool

The rules above are not left to the agent's memory. A small script, `xf`, holds the state and refuses anything that breaks them:

- no delivery before the launch gate is approved by a named person;
- no ticket starts before its dependencies are accepted, or while another ticket holds the same files;
- no ticket is accepted until its checks have passed and its reviewers have approved the code as it now stands. Proof from before a fix does not count;
- no reviewer's objection is set aside except by you, at a gate;
- no more than two fix cycles on a ticket without your say;
- no finish before every ticket is accepted or dropped with a reason, and the ship gate is approved.

While work is open you can look at it at any time (the same path note as above applies):

```sh
node .agents/skills/xtremeflow/scripts/xf.mjs status
```

`xf` only reads and writes its own folder and never runs a command, so allowing it in your agent's permission settings cannot execute anything. It does record your approvals, though. On Claude Code a hook checks each one against the conversation: a gate is resolved only with words you typed after it opened, so the agent cannot approve its own plan. On other agents, if you want the permission prompt to be your signature on every gate, leave `xf gate resolve` out of the allow rule. The checks themselves run through a second script, `xf-run`, which stays under your agent's normal permission prompts.

## What it adds to your repository

- `.xtremeflow/`: the plan, the state and the run logs. It is git-ignored.
- A marked block in `AGENTS.md`, and bridges in `CLAUDE.md` and `GEMINI.md`, if you ran the activation.
- Role agents and hooks for the agents you named with `--host`.

Besides the skill folder itself, nothing else. The scripts have no dependencies, make no network calls and send no telemetry. The agent uses your own git and tracker CLI.

## Changing how it behaves

- Your repository's own instruction files win over the skill. Write your rules there.
- The mandate you approve at the launch gate decides what the agent may do alone. Leave out `push` and it will not push.
- To change the model or effort of a role, edit its file in the installed skill's `roles/` folder (`.agents/skills/xtremeflow/roles/` for a project install) and run the activation again with `--host`. An update of the skill replaces that edit.
- To stop the loop guard from holding a session, set `XTREMEFLOW_GUARD=off`.

## Limits

- The skill is instructions, and a model can fail to follow instructions. `xf` and the hooks catch a good part of that, but they are not a sandbox. Keep branch protection and required reviews on.
- Codex support and four of the trackers were written from documentation and have not been run.
- It has not been run on Windows.
- Several agents working on a feature use more tokens than one. Triage keeps small work small, and the fast tier is used wherever it is enough.

## Repository layout

```text
skills/xtremeflow/
  SKILL.md               the core every agent loads
  references/            seventeen guides, loaded when needed
  roles/                 implementer, QA, E2E, reviewer, security reviewer
  assets/                templates, the activation block, model mappings
  scripts/xf.mjs         the state machine
  scripts/xf-run.mjs     runs a check and records it
  scripts/activate.mjs   wires the skill into a repository
.claude-plugin/, hooks/  the Claude Code plugin
scripts/validate.mjs     checks the skill and that the docs match the tool
tests/                   the test suite
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). `npm run check` must pass.

## License

MIT. Written by Ajay Bhatia.
