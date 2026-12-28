<p align="center">
  <img src=".github/assets/banner.svg" alt="XtremeFlow: plan with you, deliver on its own, prove every ticket" width="100%">
</p>

# XtremeFlow

**Your coding agent says the tests pass. XtremeFlow makes it show you.**

[![Release](https://img.shields.io/github/v/release/ajaybhatia/xtremeflow)](https://github.com/ajaybhatia/xtremeflow/releases/latest)
[![CI](https://github.com/ajaybhatia/xtremeflow/actions/workflows/ci.yml/badge.svg)](https://github.com/ajaybhatia/xtremeflow/actions/workflows/ci.yml)
[![skills.sh](https://skills.sh/b/ajaybhatia/xtremeflow)](https://skills.sh/ajaybhatia/xtremeflow)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

XtremeFlow is an engineering harness for coding agents, packaged as a skill. It makes an agent work the way a principal engineer runs a small team: agree the plan with you, get your approval, then deliver the tickets on its own with separate agents for building, testing and review, and stop only when a decision is really yours.

It has been run on Claude Code, Antigravity and OpenCode. Codex support is written from its documentation and has not been run yet. Any other agent that reads `AGENTS.md` gets the workflow without the role agents. It keeps tickets and pull requests in the tracker you already use.

## What you get

- **One approval, then it works on its own**, and stops only for decisions that are really yours.
- **A second pair of eyes on every change:** a separate agent with a fresh context reviews it.
- **Proof, not claims:** every check is recorded with its command, exit code and commit.
- **No new tracker and no dependencies:** GitHub and others, plain Node.js scripts.

It is for work where a wrong change is expensive. It costs more than plain Claude Code: the same on a typo, several times more on a feature, and most on high-risk work ([measured](bench/cost/README.md)).

[Quick start](#quick-start) · [How it works](#how-it-works) · [Install](#install) · [Using it](#using-it) · [Limits](#limits)

## Quick start

1. **Install it.** In your project's folder (you need Node.js 20 or later and git):

   ```sh
   npx skills add ajaybhatia/xtremeflow
   ```

2. **Restart your agent**, so that it finds the skill.
3. **Activate it, once per project.** Tell your agent:

   > Activate XtremeFlow in this repository.

   From then on it uses XtremeFlow for software work without being asked.
4. **Give it your first prompt.** For a new project, start from the plan:

   > I want to build a booking app for a small hair salon. Customers book online, and staff see the day's appointments. Start with the plan: ask me what you need to know, write down the requirements and the design, and break the work into tickets. Build nothing until I approve.

   In a project that already has code, just ask for what you want:

   > Add a CSV export to the orders page.

   The agent shows you a plan and waits. Answer in the chat, in your own words:

   > Approved. You may commit, push and open a pull request.

   It then works on its own, and asks you once more before it merges.

More prompts are under [Using it](#using-it).

## Why

Left alone, a coding agent tends to start typing before the problem is understood, mark its own work as done, and tell you the tests pass without having run them. Asking it to "be careful" does not change that. XtremeFlow changes it with three things:

- **A plan you approve once.** The agent shapes the work with you, then asks for one approval that covers the plan and exactly which outward actions it may take: commit, push, open a pull request, write to the tracker. It asks you once more at the end, before the merge.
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

**Triage** sizes the process to the task. A typo is fixed, checked and reported, with no ceremony. A bug fix inside a function or two also gets a test that fails first and a review by a separate agent. A feature that fits the existing design gets a short plan. New architecture, or a feature that needs a design, gets a specification, a design and a ticket plan. Risk is judged apart from size: a high-risk change always gets a plan, independent QA and a security review, however small it is.

**The launch gate** is the one approval before delivery. You see what will be built, in what order, how each ticket will be proven, and the permissions the agent is asking for.

**The ship gate** is the second approval, before the merge. You see the evidence and what was not verified, and your answer also says whether the agent may merge. Work with a plan always passes both gates, even when it is a single ticket. Only the smallest changes, which are left uncommitted for you, have neither.

**The deliver loop** then runs on its own, starting each ticket with a fresh context where the agent allows it. At normal risk the agent writes the change itself, records every check, and sends the diff to one reviewer who did not write it. Testing tickets go to their own agent. At high risk a separate implementer builds, and QA, code review and security review are each done by their own agent. Findings go back in one round, and the ticket is accepted only on passing evidence. Tickets run in parallel when you ask for speed.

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

The plugin brings the skill, the seven role agents and the hooks.

### Activate it in a project

Installing makes the skill available. Activating makes your agent use it without being asked. Do it once in each project, by telling your agent "Activate XtremeFlow in this repository", or by running the script yourself:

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

## Using it

There are no commands to learn: say what you want, and the agent picks the size of the process.

### Start a new project from a plan

Make a folder, run `git init` in it, install and activate XtremeFlow as above, and commit that. Then send a first prompt like this one. Replace what is in brackets, and leave out what you don't know yet: the agent asks.

```text
I want to build [what it is] for [who uses it].

It must be able to:
- [the most important thing]
- [the next one]

Not now: [what can wait].
Technology: [what you want to use, or "recommend something and say why"].
We are done when: [how you will know that it works].

Start with the plan. Ask me what you need to know, with your recommendation for
each question. Then write the requirements and the design, break the work into
tickets, and show me the plan. Build nothing until I approve it.
```

What happens next:

1. It asks its questions. Answer them, or say "Go with your recommendations."
2. It shows you the plan: the tickets, their order, how each is proven, the risks, and what it wants to do without asking. Change what you don't like: "Do the login later, and start with the calendar."
3. You approve: "Approved. You may commit." From here it builds, tests and reviews ticket by ticket.
4. It shows you the result and asks before it merges.

Already have a plan or a specification? "Read docs/plan.md, tell me what is missing or unclear, then break it into tickets and show me the plan."

A large project is delivered in parts. When one is finished: "Plan the next part."

### Other prompts

| You want to | Say, for example |
|---|---|
| Fix something small | "The date on the order list shows 1970 when an order has no date. It should show a dash." |
| Build a feature | "Add `shop import <file>`: it reads a CSV and updates the stock. If a row is bad, nothing is imported." |
| Find a bug | "The nightly export crashes since Monday. Find out why and fix it." |
| Get a plan only | "Plan how we would add PayPal. Break it into tickets, and build nothing yet." |
| Work on an issue | "Work on issue 42." |
| Review code | "Review pull request 17." |
| Go on after a break | "Continue." |
| Ask where it stands | "What is the status, and what is waiting for me?" |
| Leave it working | "I'm away until 8 tomorrow. Decide for me until then. You may commit and push." |

If you have not activated it in this project, name it: "Use xtremeflow to add a CSV export."

When it asks for your approval, type the answer in the chat. A choice you click in a dialog does not count:

| You mean | Say, for example |
|---|---|
| Yes, and it may do these things alone | "Approved. You may commit, push and open a pull request." |
| Yes, but only on this computer | "Approved. You may commit, and push nothing." |
| Not like this | "No. Leave out the Excel format, and show me the plan again." |
| Finish it | "Yes, merge it." |
| Finished, but do not merge | "Approved, but don't merge. I'll do that myself." |
| Stop | "Stop here. We'll go on tomorrow." |

A small request stays small. This is a real run in a test project, from the one-line prompt "The add function in math.js should be called sum. Rename it." The agent loaded the skill by itself, chose the Quick track, and answered:

> I renamed `add` to `sum` in `math.js` and updated the import and calls in `app.js` and `math.test.js`. `npm test` passes (1 of 1), and no references to `add` remain in those three files. I didn't run `app.js` itself, and nothing is committed.

A larger feature goes like this:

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

## Going away

Normally the agent stops at every gate and waits for you. If you are leaving for a while, you can tell it so, in your own words: until when, and what it may do without you. For example: "I'm away until Monday. Decide for me until then. You may commit, push and open the pull request."

The agent then shows you one paragraph with exactly what it understood: when you are back, what it may do, and what waits. Nothing starts until you have answered that. Type the answer yourself, in the chat. If something in the paragraph is wrong, say so, and it asks again. You can leave for 31 days at most.

From then on a separate agent, the approver, answers some of the gates for you. It gets the request, the plan, the evidence and your message, and it approves, rejects or holds. When it is not sure, it holds, and the question waits for you. A hold is final: another gate of the same kind on the same work does not get round it.

- It can decide on the plan, the scope, a design choice, and one more try at a ticket that keeps failing review.
- It never decides on a merge, a security finding, spending, production, anything irreversible, or work marked critical. The work goes as far as a pull request that is ready for you.
- It cannot use an action you did not leave, even one you had approved before, and what it approved for itself ends at the time you set. If you are not back by then, the agent does nothing outward until you are.

Work that has to wait is parked, and the rest goes on. When you are back you get a report: what is waiting for you, every question that was closed while you were gone and who closed it, what the agent decided by itself, and which tickets were finished or parked.

Before you go, the agent asks about the things that protect you while nobody is watching: a sandbox, a token that reaches only this repository, branch protection. It cannot check those itself, so please take the question seriously. Nothing restarts a session that dies while you are away. The work stays where it stopped until someone opens the next one.

How much of this is checked depends on the agent. On Claude Code `xf` looks up what you said and what the approver ruled. The same is built for Antigravity, and not yet run live. On OpenCode, Codex and the others `xf` cannot read the conversation. There you begin and end the time away yourself with `xf confirm` (below), and an approver's ruling is what the agent reports: it is recorded and shown to you as not checked. This has been run live on OpenCode, not yet on the others.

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

**Models:** roles ask for a tier, not a model: fast for docs and searching, workhorse for building and for reviews at normal risk, strong for the security review at high risk, and for testing and code review only where the risk is critical, the ticket has failed a step twice, or it was built on the strong tier. The frontier tier is used only when you ask. [`references/models.md`](skills/xtremeflow/references/models.md) maps the tiers to current models on each agent. Each ticket carries the model, effort and owner you approve with the plan. If your team has a highest model or effort, say so: the agent keeps it in `.xtremeflow/brief.md` and stays within it. A ticket that fails review twice is retried on a stronger model, within that limit.

## The `xf` tool

The rules above are not left to the agent's memory. A small script, `xf`, holds the state and refuses anything that breaks them:

- no delivery before the launch gate is approved by a named person, or by the approver you left in charge;
- no ticket starts before its dependencies are accepted, or while another ticket holds the same files;
- no ticket is accepted until its checks have passed and its reviewers have approved the code as it now stands (one exception: at normal risk, an improvement the reviewer wrote out may be applied after its approval, with the checks run again). Proof from before a fix does not count;
- no high-risk `build` or `ops` ticket is accepted without a passing verdict from QA, the reviewer and security, unless you waive one at a gate;
- no reviewer's objection is set aside except by you, at a gate that was opened after that objection;
- no more than two fix cycles on a ticket without your say. While you are away, the approver can add one;
- no finish before every ticket is accepted or dropped with a reason, and the ship gate is approved.

While work is open you can look at it at any time (the same path note as above applies):

```sh
node .agents/skills/xtremeflow/scripts/xf.mjs status
```

`xf` only reads and writes its own folder and never runs a command, so allowing it in your agent's permission settings cannot execute anything. It does record your approvals, though. On Claude Code `xf` looks each one up in the conversation (on Antigravity too: built, not yet run live). A gate closes on whole sentences you typed after it opened, on a comment you posted in the tracker since then (Claude Code only), or, while you are away, on the approver's ruling. A choice you click in a question dialog does not count, so answer gates in the chat. `xf` checks that the words were said. It cannot tell whether they mean what the agent recorded, so it keeps your whole message next to the record and shows it when a launch is approved. This catches an agent that approves its own plan. It does not stop one that sets out to cheat, and [SECURITY.md](SECURITY.md) says where the line is. On other agents `xf` takes the agent's word for what you said, and records that.

On any agent you can answer for yourself instead. Open a terminal outside the agent, in your repository, and run:

```sh
node .agents/skills/xtremeflow/scripts/xf.mjs confirm
```

It shows each question that waits, and you type the answer. Enter skips one. It refuses to run in a shell that an agent started, or in an editor's terminal that looks like one. The refusal has been seen live in Claude Code and OpenCode, and a time away has been begun with it for OpenCode.

The checks themselves run through a second script, `xf-run`, which stays under your agent's normal permission prompts.

A third, `xf-ticket`, starts and finishes a ticket: branch, worktree, state, and on GitHub the assignee, the labels and the evidence comment. For several people it can claim tickets as `claim/` branches on your remote. It runs only git and `gh`, but it does change branches and write on GitHub, so allowing it is a bigger step than allowing `xf`.

On Claude Code, `xf usage` estimates the tokens each role and ticket took. On any host, `xf retro` counts what went wrong: review findings by cause, and the fix cycles and failed runs of each ticket. It is a report for you, and changes nothing about how the agents work. Between tickets, a session can be cleared safely: a new one goes on from the saved state. With the Claude Code plugin the agent does that itself (below). Elsewhere it may tell you it is a good moment, and does not wait for you.

## In Claude Code: clearing and usage limits

The plugin carries a mod, a small program that runs inside Claude Code (2.1.287 or later, on unless you turned mods off; the skills CLI does not install it):

- **It clears the context between tickets** and carries on from a note the agent saved. It does not clear while a helper or a background command runs, or when the note is older than ten minutes. A message from you cancels it. Gates still wait for you. A headless session is never cleared unless you name its host in the plugin setting `headlessHosts` (for T3 Code: `t3-code`) and the host has sent that Claude process a second message, so a one-shot run, which gets only one, is left alone. A host that starts Claude anew for each message is therefore never cleared. Name only a host that keeps the session open. It is tested in the terminal and in a headless session with streamed input, not inside T3 Code, the desktop app or an IDE. If Claude Code asks permission for `clear_and_continue`, allow it for good.
- **It watches your subscription's limits.** It tells you at 75% of the 5-hour or weekly window, and from 90% it refuses the start of a new ticket until you write something. No check or review is ever skipped to save usage.

## Keeping the cost down

- Use the workhorse model for the main session.
- Clear the session between unrelated tasks; `/rewind` takes back a wrong turn without arguing it.
- Keep `CLAUDE.md` and `AGENTS.md` short, with rules for one folder in that folder.
- In a large repository, install a [code intelligence plugin](https://code.claude.com/docs/en/plugins/code-intelligence) for your language, and deny reading generated files and fixtures in the permission settings.
- Test with a reporter that prints little when tests pass.

## What it adds to your repository

- `.xtremeflow/`: the plan, the state and the run logs. It is git-ignored. If a repository you cloned comes with one committed, `xf` refuses to use it, because the approvals in it are not yours.
- A marked block in `AGENTS.md`, and bridges in `CLAUDE.md` and `GEMINI.md`, if you ran the activation.
- Role agents and hooks for the agents you named with `--host`.

Besides the skill folder itself, nothing else. The scripts have no dependencies and send no telemetry. Only `xf-ticket` reaches the network, through your own `git` and `gh`. The agent uses your own git and tracker CLI.

## Changing how it behaves

- Your repository's own instruction files win over the skill. Write your rules there.
- The mandate you approve at the launch gate decides what the agent may do alone. Leave out `push` and it will not push.
- To change the model or effort of a role, edit its file in the installed skill's `roles/` folder (`.agents/skills/xtremeflow/roles/` for a project install) and run the activation again with `--host`. An update of the skill replaces that edit.
- To stop the loop guard from holding a session, set `XTREMEFLOW_GUARD=off`.

## Limits

- The skill is instructions, and a model can fail to follow instructions. `xf` and the hooks catch a good part of that, but they are not a sandbox. Keep branch protection and required reviews on.
- Going away is new. It is tested against the format of recorded Claude Code sessions, but it has not been through a long unattended run.
- Checked approvals and away mode on Antigravity, and away mode on Codex, are built and tested, and not yet run live. On Claude Code and OpenCode one small unattended run each has been done.
- The ticket lead has not been run live as part of a delivery, and what it does to the cost has not been measured.
- Two real people have not yet delivered one plan together, and claims have not been tried on a hosted remote.
- Codex support and four of the trackers were written from documentation and have not been run.
- On Windows the tests run in CI; a delivery by a live agent has not been run there.
- Several agents working on a feature use more tokens than one, so role agents are used only where risk or speed calls for them. In a comparison on five small tasks with 1.8.0, one run each, the cost was the same as plain Claude Code on a typo, 4.5 times on a normal feature, and 15 to 30 times on high-risk work ([how it was measured](bench/cost/README.md)).

## Repository layout

```text
skills/xtremeflow/
  SKILL.md               the core every agent loads
  references/            guides, loaded when needed
  roles/                 implementer, QA, E2E, reviewer, security reviewer, ticket lead, approver
  assets/                templates, the activation block, model mappings
  scripts/xf.mjs         the state machine
  scripts/xf-run.mjs     runs a check and records it
  scripts/xf-ticket.mjs  starts and finishes a ticket with git and gh
  scripts/activate.mjs   wires the skill into a repository
.claude-plugin/, hooks/  the Claude Code plugin
scripts/validate.mjs     checks the skill and that the docs match the tool
tests/                   the test suite
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). `npm run check` must pass.

## License

MIT. Written by Ajay Bhatia.

If XtremeFlow saves you from a bad merge, a star helps others find it.
