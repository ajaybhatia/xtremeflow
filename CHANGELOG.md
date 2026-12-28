# Changelog

## 1.9.0 - 2026-12-28

- The context can be cleared between tickets in a headless session that stays open, for the hosts you name in the new plugin setting `headlessHosts` (for T3 Code: `t3-code`). Empty by default, and only from the host's second message on, so a one-shot run is left alone.

## 1.8.1 - 2026-12-25

- A ticket that could be accepted but conflicts with another change goes back once without spending a fix cycle: `xf ticket set <id> in-progress --conflict`. `xf` asks git whether the conflict is there.
- The high-risk verdicts are named early: `ticket add` and `status` show a ticket's risk, and `review` says which verdicts are still owed.

## 1.8.0 - 2026-12-25

- **Claude Code clears its own context between tickets**, and goes on from a saved note, with no one at the keyboard.
- **A warning at 75% of a usage limit, and no new ticket from 90%** until you say so. Both come from a mod in the plugin.
- Helpers run tests with quiet output, a builder runs only the tests of what it touched until the end, and reviewers are given the list of changed files.
- The delivery guide is split: starting, stopping and finishing moved to `references/start-finish.md`.
- Safer by the findings of the Snyk audit on skills.sh: the activation block no longer carries an install command, an outsider's issue or comment does not become work on its own, and ignored files that cannot be rebuilt are moved out before a worktree is removed. Projects already activated get the new block when activated again.
- Setup notes for keeping the cost down.
- Measured on the five tasks of [`bench/cost/`](bench/cost/README.md): every hidden check passed, $9.80 against $10.38 for 1.7.2, one run each. That is too small to call a saving. Clearing between tickets is not measured.
- Five tasks compared with plain Claude Code on 1.7.2 ([`bench/cost/`](bench/cost/README.md)): the same cost on a typo, 5 times on a normal feature, 21 to 27 times on high-risk work. The cheaper models of 1.7.2 show no measurable saving.

## 1.7.2 - 2026-12-25

- **High-risk work should cost less.** QA and code review now run on the workhorse tier at high effort; the security review stays on the strong tier. Critical risk, a ticket that failed a step twice, or one built on the strong tier uses the strong tier for all three. This is a weaker check than before for QA and code review. The saving is not measured.
- What the published figures say, for the Claude 5.6 models only: at code review and high effort, the workhorse model caught 70% of known bugs against 76% for the strong one, and 77% of critical bugs against 85% ([CodeRabbit](https://www.coderabbit.ai/blog/claude-opus-sonnet-5-6-code-review)). On an internal test of rediscovering known vulnerabilities, with safeguards off, it scored 85.6% against 91.2% ([Anthropic](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6)). Neither compares them at writing tests. Keeping the security review strong is a judgement about what a miss costs; these figures do not show a wider gap there.

## 1.7.1 - 2026-12-25

- The cost comparison with plain Claude Code is in [`bench/cost/`](bench/cost/README.md): tasks, hidden checks, runner and every result. Nothing in the skill behaves differently.

## 1.7.0 - 2026-12-24

- **Fewer agents and lower models by default.** At normal risk the session writes the change itself and one fresh reviewer reads the diff. Implementer and lead agents are for high risk, parallel work when you ask for speed, or a fresh context. Testing stays independent, and QA at high risk stays on the strong tier. At high risk the other roles no longer move up one tier: the builder runs on the workhorse tier, code and security review on strong instead of frontier. Normal-risk review runs on the workhorse tier; security review runs at high effort instead of extra high. An improvement applied after an approval at normal risk is not reviewed again.
- Reviewers and testers keep scratch files in a folder of their own and never delete by pattern (#17).
- A fix after an approval is reviewed again. A first comparison, three small tasks, one run each, on a build just before the release: about half the cost of 1.6.0 and still about 12 times plain Claude Code, with every hidden check passed by all three.
- Each ticket starts with a fresh context where the host allows it, no polling, and a ticket template detailed enough for a cheaper model. If you use role agents that the activation wrote, run it again with `--host`.

## 1.6.0 - 2026-12-24

- **The number of tickets built at the same time comes from the plan.** The launch package proposes it from the widest wave of tickets, lowered to what your machine can carry, and gives the reason. A ticket that waits only for this limit is reported to you once.
- **The limits you approve are the ones in force.** `xf gate open launch` takes `--max-writers` and `--max-fix-cycles`, and your approval sets them. Until now an approval in a terminal with `xf confirm` always kept the old numbers, and one in the chat kept them unless the agent repeated the new ones. An approver who answers while you are away can lower them, never raise them. `xf away report` tells you if one did.
- `xf next` gives `writer limit reached` only for tickets that a higher limit would start. One that shares files with such a ticket now says so.

## 1.5.0 - 2026-12-24

- **What goes wrong is recorded and counted.** A review that asks for changes can name the cause of each finding, from a fixed list of ten: `xf review <ticket> changes --cause edge-case,test-gap`. `xf retro` counts them over all plans in the repository, with the fix cycles and failed runs of each ticket. It is a report: no agent works differently because of it. Findings recorded before this version have no cause.
- `xf usage` counts a closed plan only until it closed, not what was spent in the repository afterwards.

## 1.4.0 - 2026-12-24

- **A ticket can have its own lead.** In a plan with several tickets, a new role agent, `xf-lead`, takes one ticket through the build, the checks and the reviews in a context of its own and returns a short report. The orchestrator still reads the diff, accepts and merges, and gates still go to you. It is used where one subagent can start another: Claude Code, and by their documentation Antigravity and OpenCode. If you use role agents that the activation wrote, run it again with `--host` to get the new one.
- **`xf-ticket start` and `finish` take a ticket through its first and last steps in one command**: branch, worktree, state, and on GitHub the assignee, the `model:` and `effort:` labels and the evidence comment. `xf-ticket sync` marks tickets that somebody else holds on GitHub. Known limit: `finish` compares files, so it cannot tell that a conflict was settled wrongly. A ticket started under 1.3.0 whose note names a short base needs it again, in full, before `finish`: `xf ticket edit <id> --note "base <full commit id>"`.
- **Each ticket carries a model, an effort and an owner**, and you approve them with the plan. `xf` refuses the launch while one is missing. State the highest model and effort your team allows, and every role stays within it.
- **Several people can deliver one plan**, each with their own agent, through the repository and its tracker alone: owners, claims only one side can win, reported verdicts, tickets in parts, questions. Not yet tried by two real people, or on a hosted remote.
- **A finding of `xf-qa` can be cleared by a test run**: the tests that failed must pass, unchanged, on the fix. Otherwise it looks again.
- **`xf usage`** estimates the tokens by role and ticket, on Claude Code.
- **The agent tells you when a session can be cleared**: after an accepted ticket, when nothing is in flight, `xf next` prints a line that says so. First it leaves notes for the tickets that depend on the finished one. It does not wait for you.
- **The agent researches the established practice before it decides a design**, and lists what must be done before a first deployment: as tickets of their own, or as owed in the completion report.
- **A test case document for testers and sign-off**: every criterion with its steps, its tests and its latest result. It is planned only when somebody outside the team tests or signs off. The skill also says how to build the check that compares it with the test results in your repository.
- **Browser tests** run with reduced motion, and a new one is repeated before it is accepted. A screen that changes data owes tests for focus, a lost answer, stale messages and long names.
- **Checks that start containers clean up after themselves**, and the agent never runs a general prune. A check that failed because the disk was full is run again and is no fix cycle.
- None of this has been measured yet: whether it lowers the cost of a delivery is not known.

## 1.3.0 - 2026-12-23

- **`xf` runs several commands in one call**, with a `+` between them: `xf check + next`. The first failure stops the rest and is named. A gate is resolved only by the first command of a chain. An option whose whole value is a plus sign is now written `--note=+`.
- **`xf` enforces the high-risk checks.** `xf` accepts a `build` or `ops` ticket of high or critical risk only with a passing verdict from each of `xf-qa`, `xf-reviewer` and `xf-security`. Only you can leave one out, at a gate, and the agent may not propose it. A waiver covers only findings on the current code. The plan cannot change while you are asked to approve it. After the launch, only you lower a ticket's risk, at a gate that says so. Dropping a high-risk ticket needs your answer at a gate that names it, and the ship gate lists what was dropped. A ticket added without `--risk` takes the initiative's. `xf` cannot tell whether a new ticket marked normal really is, or who wrote a verdict.
- **High risk is defined by what a mistake costs**: one whose harm stays after the code is reverted. A feature that writes through the existing store, such as an import, is normal risk.
- The route for a plan with one ticket is written for these chains, and its commands no longer use shell variables or `&&`, which Claude Code refuses.
- By script, the one-ticket route takes 18 calls at normal risk instead of 25. No run with a live agent has measured the cost of this version.

## 1.2.0 - 2026-12-23

- **Small work gets a smaller process.** Size now decides the track, and risk decides the checks. A bug fix within a function or two needs no plan, only a test that fails first and a fresh review. High risk no longer forces the full specification and design: it always brings independent QA and a security review.
- **A plan with one ticket has a short route of its own**, `references/one-ticket.md`: no launch document and no completion file, and the commands of each step in one call. Both gates, the evidence and the independent review stay.
- **You are asked about the merge once.** `xf gate open ship --allow merge` asks for it, and your answer at the ship gate covers that one merge. A no there also overrules a launch that allowed it, and when two answers overlap, you are asked again. The launch mandate needs `merge` only when every ticket has its own pull request.
- The saving is expected from recorded runs, where a small fix spent most of its calls on process. It has not been measured yet.

## 1.1.1 - 2026-12-23

- **An approval that an approver only quotes no longer counts as its ruling.** In 1.1.0 `xf` could take it for one on Claude Code, when a background approver's message had one line of its own above the quote.
- A ruling in a message without Claude Code's hand-back line, as older versions send it, is now found.
- **The agent no longer handles a tracker's credentials.** You sign in, and the tool keeps the login. Bitbucket goes through Atlassian's MCP server, or `curl --netrc` with a line you add to `~/.netrc` yourself. Linear goes through its MCP server only. Azure DevOps uses `az devops invoke` where it used REST.
- The skill now tells the agent to dispatch reviewers and approvers on at least the model and effort in their role file, and to set reviewers no limit on tool calls.

## 1.1.0 - 2026-12-22

- **Away mode.** `xf away ask` puts the terms to you: until when, and which actions you leave. Your answer to them starts the away. A new role agent, `xf-approver`, then rules on launch, scope, design and quality gates, and `xf` applies the ruling it finds in the report. Everything else waits for you, merges included. The limits hold in every initiative of the repository until you write again, and `xf away report` shows what happened. The guide is `references/away.md`. It is fully checked on Claude Code, where one small unattended run has been done.
- **Approvals are checked by `xf` itself.** On Claude Code it finds the session's transcript and looks your answer up, with or without the hook and however the command is written. In 1.0.0 any `--link`, a flag before the gate id, or a report from a background agent could close a gate. A quote must now be whole sentences you typed, in any script. Pasted text does not count, nor does anything from before you last left. Messages you send while the agent works count. Each gate records whether it was checked, and the whole message it was answered with.
- **`xf confirm`: answer for yourself, on any agent.** You run it in a terminal outside the agent. It shows each open gate, a launch with its tickets, and the terms of an away, and you type the answer. It refuses to run in an agent's shell, seen live in Claude Code and OpenCode.
- **Checked approvals and away mode on Antigravity.** `xf` finds your answer in the conversation and in the history of typed prompts, and the approver's report among the messages. Built and tested, not yet run live.
- **Away mode on agents whose conversation `xf` cannot read**, such as OpenCode and Codex. Only `xf confirm` begins and ends it. An approver's ruling is passed with `--report` and marked as not checked. While you are away, `xf` takes no answer of yours on the agent's word. Run live on OpenCode, not yet on Codex.
- `xf gate open launch` takes `--allow`, the actions the agent asks for, so that `xf confirm` can show them. `xf` names any action that was allowed beyond them.
- The role agents generated for Antigravity may use `send_message`, the only way their report reaches the orchestrator.
- **A tracker comment or review is read as a record**: its link, its author's account, its words and its date, from an issue or a pull request and nowhere else. Output filtered with `--jq` or `--template` is refused. A resumed session accepts the account you named at an earlier gate or when you left. Text that XtremeFlow posts carries a marker and answers nothing.
- **A finding is waived only at a `security` or `quality` gate opened after that reviewer's latest one.** In 1.0.0 any earlier approval that held the ticket would do.
- **State that git tracks is refused.** A repository could ship a `.xtremeflow/` folder with approvals already in it. If yours is tracked on purpose, take it out first: `git rm -r --cached .xtremeflow`.
- The hooks no longer miss input that reaches them late. They used to let everything through when that happened.
- `activate.mjs` writes and deletes nothing through a link that leads out of the repository or into `.git`. It stops before the first change and names the path. A `CLAUDE.md` that links to `AGENTS.md` no longer replaces its content with an import of itself.
- `xf` reads no state through a symbolic link, and its messages no longer show a piece of a state file it cannot parse.
- `./src/api/**`, `src//api/**` and `src\api\**` claim the same files as `src/api/**`. So does `SRC/api/**`. An absolute path or one outside the repository claims everything.
- `xf-run` does not start a program named in the repository's `core.fsmonitor` setting.

## 1.0.1 - 2026-12-22

Security release. Please update.

- **`xf` no longer writes through symbolic links or outside `.xtremeflow/`.** In 1.0.0 a repository that came with its own `.xtremeflow/` folder could make the stop hook overwrite any file you can write. If that file was a shell start-up file, this could run a command of the repository's choosing.
- If you linked `.xtremeflow` to another place yourself, `xf` now refuses to write there. Use a real folder.
- Delete any `.xtremeflow/` folder that came with a repository before an agent works in it: `xf` still reads the state in it.

## 1.0.0 - 2026-12-14

First release.

- The `xtremeflow` skill: Orient, Triage, Shape, Launch gate, an autonomous deliver loop, Ship gate.
- `xf`, a zero-dependency state machine that keeps the plan, the gates, the mandate and the evidence, and refuses moves that break the rules.
- `xf-run`, which runs a check and records its result as evidence. It is the only script that executes a command.
- Five role agents: implementer, QA, E2E, reviewer, security reviewer.
- Seventeen references loaded on demand, and eleven document templates.
- `activate.mjs`, which wires the skill into `AGENTS.md`, `CLAUDE.md` and `GEMINI.md`, and installs role agents and hooks for Claude Code, Antigravity, Codex and OpenCode.
- A Claude Code plugin with session-start and stop hooks, and a pre-tool hook that accepts a gate resolution only when it quotes the human's answer.
