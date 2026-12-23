# Orchestration: workers, contracts, isolation

You hold the plan and the judgement. A worker holds one contract and returns one report. Everything it needs is in the contract; everything you need is in the report.

## Roles

| Role | Agent | Tickets | Writes | Tier and effort |
|---|---|---|---|---|
| Implementer | `xf-implementer` | `build`, `ops`, `docs`, security fixes | Code and tests | workhorse, medium |
| QA engineer | `xf-qa` | `qa`. Also proves high-risk `build` and `ops` tickets before their review | Tests only | workhorse, medium |
| E2E engineer | `xf-e2e` | `e2e` | Tests only | workhorse, medium |
| Reviewer | `xf-reviewer` | The reviews that `references/deliver.md` (Review) assigns it | Nothing | strong, high |
| Security reviewer | `xf-security` | `security` reviews, and the reviews that table assigns it | Nothing | strong, xhigh |
| Ticket lead | `xf-lead` | One started ticket of any type (A lead per ticket, below) | Nothing | strong, high |
| Approver | `xf-approver` | None. It rules on gates while the human is away (`references/away.md`). Only the main session dispatches it | Nothing | strong, high |

`references/models.md` maps each tier to a model on each host, and sets the ceiling. The files in `roles/` carry these defaults. Pass model and effort on every dispatch, by the rules in that file.

## A lead per ticket

On the Full track, or with more than one ticket left, give each ticket you start to an `xf-lead`, where a subagent of the host can dispatch another (`references/hosts.md`, Capabilities). The ticket's contracts, reports and findings stay in its context, and 25 lines come back to yours. Independent tickets may each have one, within the writer limit. A one-ticket plan uses none.

1. Start the ticket yourself, then dispatch the lead with what `xf-ticket start` printed, the initiative's slug, the absolute paths of the main checkout and the skill directory, the design paragraphs, the hand-off notes and the ceiling.
2. **READY**: `xf evidence show --ticket <id>` must hold every check and verdict the ticket owes, at the head it names. Read the diff yourself, then Accept (`references/deliver.md`).
3. **OPEN QUESTION**: answer it from the plan or raise the gate, then send the answer to the same lead, or to a fresh one with its report. **FAILED**: Decide.

## Dispatching a role

Use the first of these that the host offers. `references/hosts.md` has the specifics.

1. **A named role agent**: `xf-<role>`, or `xtremeflow:xf-<role>` when XtremeFlow is installed as a plugin. Where none exist, go to 2: creating them is activation, which the human asks for (`references/hosts.md`).
2. **A generic subagent**, given the body of `roles/xf-<role>.md` as the opening of its prompt, then the contract.
3. **A companion agent**: another vendor's CLI run as the worker, when the mandate allows `companion-agents`.
4. **Yourself, in sequence**, on a host with no subagents. Independence then rests on a separate pass: finish the implementation, set its reasoning aside, and review the diff cold against `references/review.md`. Record it as what it was, under the role it stands for, with a pass of its own for each role the ticket owes: `xf review <id> approve --by "xf-reviewer (orchestrator, second pass)" --note "..."`.

## The task contract

A worker starts with nothing but its contract. Fill `assets/templates/task-contract.md` completely:

- **Ticket**: id, title, tracker reference, model, effort and owner as `xf status --json` has them, and the acceptance criteria in full. A link is not enough; the path of `tickets/<id>.md` is, when the worker shares this checkout.
- **Context**: the paragraphs of the PRD and design that bear on this ticket, the decisions already made with the practice they follow (`references/spec.md`, Research before deciding), the ticket's Entry points when it adds one, and the code to read first. Enough to build without re-deriving the design, and nothing more.
- **Workspace**: the worktree path, the branch, the base commit and the commit to start from. Some hosts start a worktree from the default branch on a branch of their own naming, so the contract tells the worker how to get onto the ticket branch. For a fix cycle, dispatch into the ticket's existing worktree where the host allows it.
- **Files**: what the worker may change. Everything else is read-only.
- **Checks**: the setup command and the exact verify commands from `.xtremeflow/brief.md`.
- **Skill directory**: the absolute path of this skill, and the references this worker must read beyond its role file: `references/operations.md` for `ops`, `references/change-safety.md` for a schema, migration or API change, `references/security.md` for a security fix.

Done when no placeholder is left in the contract and the sections that do not apply to this dispatch are deleted.

## Isolation

Each writer gets its own branch and working tree.

1. **Host isolation**, where the host can start a subagent in a worktree. The worktree is the worker's working directory.
2. **A worktree that `xf-ticket start` makes** and `finish` removes. `xf-ticket start <id> --branch <branch> --worktree <dir>` chooses both names. By hand, `git worktree add --no-track -b <branch> <dir> <base>`: put it where the repository already keeps worktrees. Where it has no such place, use `.xtremeflow/worktrees/<slug>-<ticket>`: inside the repository, so that a sandboxed worker can write there, and git-ignored.
3. **No isolation**: one writer at a time on the work branch. This is the `single` branch model.

A tool that scans the whole tree from the main checkout, as some test runners do, will find the copies under `.xtremeflow/worktrees/`. In that case use a hidden sibling folder, `../.<repo>-worktrees/`, and ask the human to allow the path. From there, `xf`, `xf-run` and `xf-ticket` need `--dir <main checkout>`. With several initiatives open, each needs `--slug <slug>` anywhere.

A fresh worktree has no installed dependencies, no build output and no local environment file. The contract's setup command covers that.

## Parallelism

- Start every ticket that `xf next` lists. It has already applied the dependencies, the open gates, the file claims and the writer limit.
- A file claim is only as true as the plan's `--files`. When a worker comes back BLOCKED with a list of files, compare it with the claims of the tickets in flight. Free: `xf ticket edit <id> --files "..."`, and send the worker on. Taken: the second ticket waits.
- A ticket that somebody else builds: `xf ticket edit <id> --held <who>`. Its files count as claimed. Never mark a ticket of your own as held to get past a claim, a limit or a check.
- `xf-reviewer` and `xf-security` write nothing, so they run in parallel freely. `xf-qa` writes tests into the ticket's branch, so on a high-risk ticket it runs first, and its tests are recorded with `xf-run` before the others start.
- Dispatch one pass as one batch. Verify each report when it lands instead of waiting for the slowest worker.

## Token discipline

Your context has to last from the Launch gate to the Ship gate.

- **Delegate reading.** Exploring a subsystem, digesting a long log or surveying a dependency is a worker's job. You keep the conclusion.
- **Contracts carry excerpts**: the criteria and the design paragraphs for this ticket, not the documents.
- **The report is the interface.** A report that lacks something goes back; the worker's transcript stays unread.
- **`xf-run` keeps check output out of your context.** Open a log only for the failure you are diagnosing.
- **`xf status --json` is your memory.** After a compaction or a long pause, read it.
- **One fix list per cycle.** Collect every finding before returning a ticket.
- **Start fresh after an accepted ticket** (`references/deliver.md`, Report). Seen once, on one host: about 224,000 tokens a call before a clear, 89,000 after it with the next ticket loaded.
- **`xf usage`** estimates tokens by role and ticket on Claude Code, so begin each dispatch's description with the ticket's id.

## Disk space

Where the brief says that checks leave something behind:

- Look at free space before a full check, and after a failure without a clear cause. A check that failed on a full disk is rerun after the clean-up: no fix cycle.
- Clean up with the brief's command. Without one, list first, and remove only what this repository's checks created, told by project name, label or id, never by age alone.
- Never run a general prune, such as `docker system prune`: it takes what belongs to other projects. Anything else is the human's to clean.

## Companion agents

Another vendor's agent makes the most independent reviewer, because a different model does not share the author's blind spots. It also spends on another account and sends the code to another provider, which is why it needs `companion-agents` in the mandate.

Run it headless with the role file and the contract as its prompt, read-only for review roles:

| CLI | Non-interactive form |
|---|---|
| Claude Code | `claude -p "<prompt>" --agent xf-reviewer --model <alias> --effort <level> --permission-mode plan` |
| Antigravity | `agy -p "<prompt>" --agent xf-reviewer --model <id> --effort <level> --mode plan --print-timeout 20m` |
| Codex | `codex exec --sandbox read-only -m <model> -c model_reasoning_effort=<level> "<prompt>"` |
| OpenCode | `opencode run "<prompt>" --agent xf-reviewer --model <provider/model>` |

Confirm the flags with `--help` before the first use. A companion's report is validated like any other.
