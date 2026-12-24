# Deliver: the autonomous loop

A Standard plan with one ticket runs by `references/one-ticket.md`, which sends you here where it needs to.

The Launch gate is approved and the state says `delivering`. Every outward action is checked against the mandate first: `xf can <action>`. A no is answered by an `outward` gate, whose approval covers that one action (`references/gates.md`, The mandate); for the merge of the initiative, by the Ship gate.

## Before the first pass

1. **Choose the branch model** and record it: `xf set --branch-model <model> --base <branch> --integration <branch>`. On `single`, `--integration` names the work branch; on `trunk`, leave it out.

   | Model | Use when | Shape |
   |---|---|---|
   | `single` | The default: tickets one after another | One work branch. Tickets land on it in order. One pull request |
   | `integration` | Parallel tickets, when the human asked for speed | A branch per ticket, merged by you into an integration branch. One pull request from the integration branch |
   | `trunk` | The team reviews one small pull request per ticket | A branch and a pull request per ticket against the base branch. A dependent ticket starts when its dependency is merged |

   Follow the repository's branch naming. Where it has none: `xf/<slug>` for the work branch on `single`; `xf/<slug>/integration` and `xf/<slug>/<ticket>` on `integration`; `xf/<slug>/<ticket>` on `trunk`. Where the tracker links branches by key (Jira, Linear), the key replaces `<ticket>`.

2. **Create that branch, and leave the human's checkout alone.** Every branch lives in a worktree of its own (`references/orchestration.md`, Isolation), except on `single` when the main checkout is clean:

   ```text
   integration   git worktree add --no-track -b <integration branch> .xtremeflow/worktrees/<slug>-integration <base>
   single        git switch --no-track -c <work branch> <base>          the main checkout is clean
                 git worktree add --no-track -b <work branch> .xtremeflow/worktrees/<slug> <base>          it is not
   trunk         nothing: each ticket makes its own
   ```

3. **Publish the plan** when the mandate allows `tracker-write`. On the Full track, first create the tracking issue, one parent issue with the PRD as its body, and record it: `xf set --parent "<reference>"`. Then create each ticket in the tracker, link it to that parent and to its dependencies, and record the reference with `xf ticket edit <id> --ref "<reference>"`. Tickets that already exist are only linked. Several people: assign each issue to its owner (`references/team.md`). Without a tracker, `tickets/<id>.md` is the ticket; so it is for a Standard-track request from the chat, unless the repository's rules ask for more.

4. **Prove the baseline.** Run the verify commands on the base commit before changing anything. Run them directly, not through `xf-run`: a red baseline recorded on a ticket would block its acceptance. Report a red one to the human before the first dispatch and record it: `xf decide "<check> is red on <base sha>" --why "<its last lines>"`. If it stops you from proving a ticket, that is a `quality` gate.

## The loop

### 1. Select

`xf next` prints the tickets that may start and why the others wait. Take one; all of them only when the human asked for speed and the branch model is not `single`.

`writer limit reached` means that a ticket waits for nothing else. With speed asked, the first time tell the human in one line, at once or with the next heartbeat: which tickets wait, the limit approved at launch, and the number you recommend, which may be the same one. Record that you did (`xf decide`), do not repeat it, and go on without waiting. If they raise it, that is a second launch gate, with the whole `--allow` list again (`references/gates.md`, The mandate). On `single` there is nothing to tell: the branch model sets the limit.

### 2. Build

For each ticket:

1. `xf-ticket start <id>`. It makes the branch and worktree (on `single` neither), sets the ticket `in-progress`, assigns and labels its GitHub issue, and prints the workspace. On `trunk`, first `git fetch`, then add `--base <remote>/<base>`: the local base lacks what was merged on the remote. Move the ticket to the project's in-progress state yourself; on another tracker assign it too. Where the command cannot serve: `git worktree add --no-track -b <branch> <dir> <base>`, then `xf ticket set <id> in-progress --branch <branch> --note "base <full commit id>"`. The base is the integration branch's head, on `trunk` `<remote>/<base>`; on `single` it is the work branch's head.
2. Normal risk: write it yourself in that workspace, to the ticket, and commit. A `qa` or `e2e` ticket, high risk, parallel work, or a ticket on a stronger model than yours: fill `assets/templates/task-contract.md` and send it to the role agent for the ticket's type, on the ticket's model and effort (`references/orchestration.md`), or to its `xf-lead` (same file).

Send the contracts of one pass together, so that the workers run in parallel.

### 3. Verify

Your own committed work goes to `in-review` and item 4. When a worker reports:

1. Check the report against the format its role file defines: a status or verdict, every criterion or journey mapped to a test, every check or suite with its exit code, and the branch and commit where the role commits. An incomplete report goes back once. A second one counts as a failure.
2. **BLOCKED.** The ticket stays `in-progress`. When the PRD, the design or the code holds the answer, send it back to the same worker, a list of files by comparing claims (`references/orchestration.md`, Parallelism). When they do not, raise a `scope` or `design` gate that holds this ticket only, park the ticket with `xf ticket set <id> blocked --note "gate <gate id>"`, and move on to the others.
3. **Any other status** (DONE or FAILED, PROVEN or DEFECTS, PASSED or FAILED, PASS or FINDINGS): the worker finished. `xf ticket set <id> in-review`. Read `git diff <base>...<branch> --stat`, then the diff. It must stay inside the ticket's files and its criteria.
4. Record every check this ticket type owes (`references/verification.md`):

   ```text
   xf-run --ticket <id> --label <check> --cwd <worktree> -- <command>
   ```

   A red check skips review and goes straight to Decide, unless the disk was full (`references/orchestration.md`, Disk space).

   On POSIX hosts `xf-run` uses no shell. Wrap a command that needs one (a pipe, `&&`, a redirect, a glob, a `VAR=value` prefix) in `sh -c '<command>'`.

   After a fix, every check runs again: `xf` counts the latest run of each label since the ticket last went back to work. A red run, even a mistyped one, is cleared only by a green one under its label.

   Without `--cwd`, `xf-run` tests the folder you stand in. Run `xf` and `xf-run` from the main checkout or from a worktree under `.xtremeflow/worktrees/`. From a worktree anywhere else they find no state: pass `--dir <main checkout>`.

### 4. Review

| Ticket | Reviewers, none of whom wrote it |
|---|---|
| `build` | `xf-reviewer`. High risk: first `xf-qa`, which derives its own tests from the criteria, then `xf-reviewer` and `xf-security` on the result |
| `qa`, `e2e` | `xf-reviewer` on the tests: does each one prove its criterion, and would it fail if the feature broke? |
| `security` | A hardening change: `xf-security` and `xf-reviewer`. A review ticket: see below |
| `ops` | `xf-reviewer`, with a dry run or a plan output recorded as evidence. High risk: first `xf-qa`, which proves the change and its rollback from the criteria, then `xf-reviewer` and `xf-security` on the result |
| `docs` | You, when a worker wrote it; otherwise `xf-reviewer` |

A reviewer gets a contract with the ticket, the design paragraphs the change must follow, the base and head commits, the recorded evidence table and the skill directory. It gets no history: no report, reasoning or conversation. On a second look it also gets the findings of its role and the commit they were made at.

A `security` ticket that is a review has no diff and needs no branch: start and accept it with `xf ticket set`. Its Verify records the audit and the scans with `xf-run`. Its report is the review: record the verdict with `xf review`. Each CRITICAL or HIGH finding becomes a fix ticket or a `security` gate. The review ticket stays `in-review` until they are settled; then `xf-security` checks the fixes, and its new verdict is recorded.

Record each verdict as given, when it lands. `--by` is the role's name, alone or followed by a comma or a bracket, by which `xf` finds it:

```text
xf review <id> approve|changes --by "<reviewer, model>" --note "<blocking findings and improvements, in a line>"
```

`changes` is any report that leaves something blocking: a reviewer's CHANGES REQUIRED, a QA engineer's DEFECTS, a security finding of Critical or High. A reviewer's BLOCKED is no verdict and no fix cycle: give it what it says is missing and dispatch the review again.

With `changes`, add `--cause <word,word>`: one word for each blocking finding, by what was behind it, and the same word again when it repeats. When the verdict is `changes` only because a check was not run, leave `--cause` out.

| Cause | The finding is there because |
|---|---|
| `criteria-missed` | An acceptance criterion was not met or misread |
| `edge-case` | An input, state or order of events was not thought of |
| `unsafe-delete` | Something could be deleted or overwritten that must stay |
| `untrusted-input` | Text or data from outside was trusted |
| `wrong-api` | A library, tool or interface was used as it does not work |
| `test-gap` | Behaviour that matters has no test that would fail |
| `brittle-test` | A test fails, or passes, for a reason that is not the code |
| `file-claim` | The plan gave the ticket the wrong files, or two tickets the same ones |
| `environment` | The machine, the setup or a service was behind it |
| `other` | None of these. Do not stretch one to fit |

**A run can clear a finding of `xf-qa`** that its tests hold whole. It commits them first; you run them with `xf-run` on a clean tree at that commit, then record:

```text
xf review <id> changes --by xf-qa --tests "<files>" --commit <sha> --run <label> --note "<findings>"
xf review <id> cleared --by xf-qa --run <label>     once the same command passes on the fix, whose commit contains the tests
```

This holds for its first and only finding on the ticket. Otherwise `xf-qa` looks again, and so it does when the fix changes behaviour its tests do not cover, or it asked to: `xf` cannot tell, you judge. `--tests` names exactly the files the command runs: `xf` does not compare them.

### 5. Decide

You rule on every item.

| Outcome | Action |
|---|---|
| Checks green, a passing verdict from every reviewer (APPROVE, PROVEN, PASS), every improvement applied or answered | Accept |
| A red check, a blocking finding, or an improvement worth making | `xf ticket set <id> in-progress --note "<summary>"`, then one fix round with all of them: yours, or where a worker built it, a fresh worker's (the contract's "For a fix cycle"; the first one only when its history matters). Verify again, then review again: `xf` counts no verdict from before the round, so never record an old one anew. Normal risk: `xf-reviewer` looks again, also when it had approved. High risk: all three roles do (a run may clear a finding of `xf-qa`, Review above). Each reads what changed since its last verdict |
| Only improvements, after an APPROVE at normal risk | Apply them as written and rerun the checks; the ticket stays `in-review`. Anything beyond what the reviewer wrote is a fix round |
| A `qa`, `e2e` or `security` ticket found a defect in code that another ticket delivered | The finding ticket keeps its failing test and stays `in-review`. The fix goes to the ticket that owns the code: `xf ticket reopen <owner> --note "<defect>"`, or a new `build` ticket when none owns it. When the fix is accepted, rerun the finding ticket's checks under the same labels. This costs the finding ticket no fix cycle |
| An improvement you decline | One line of reason in the evidence comment. Decline for cause only: out of scope, wrong, or costlier than its gain |
| A finding outside the ticket | A new ticket, here (`xf ticket add`, with `--model` and `--effort`) and in the tracker, after the research it calls for (`references/spec.md`, Research before deciding). It stays out of this diff |
| A finding against the design or the scope | A `design` or `scope` gate that holds the tickets it touches. The same research comes before a `design` gate |
| The second fix round | A worker one tier up, within the ceiling (`references/models.md`), given the full history of findings |
| A blocking finding the human accepts at a `security` or `quality` gate opened for this ticket after it, not one the ticket came under by its files | `xf review <id> waived --by "<reviewer>" --gate <gate id> --note "<what was accepted, and until when>"`, with the name the finding was recorded under. When that reviewer repeats the finding after a fix, it needs a new gate |
| `xf` refuses another cycle | `xf gate open quality --blocks <id> --question "<id> still fails <check or finding> after <n> fix cycles: another cycle, a narrower ticket, or will you take it?" --recommend "..."` |
| A worker off-contract, or two invalid reports | A fresh worker on a stronger model within the ceiling, with the same contract and a note on what went wrong |

By default, apply an improvement that removes code or complexity.

What the answer at a `quality` gate turns into:

- **Another cycle**: resolve the gate `--approved`. Each approved `quality` gate that holds the ticket allows one more fix cycle. An approver gives a ticket one of these at most. When they reject it, park the ticket (`references/away.md`, Parking held work).
- **A narrower ticket**: resolve it `--approved`, cut the criteria in `tickets/<id>.md` and in the tracker, move what was cut into a new ticket, then run the fix cycle.
- **The human takes it**: resolve it `--rejected` with their words, then drop the ticket (Dropping a ticket, below).

### 6. Accept

1. **Integrate.** In the integration worktree: `git merge --no-ff <ticket branch>`. Resolve a mechanical conflict yourself (a lockfile, two additions to one list). Anything else goes back to the worker to rebase, as a fix cycle. After a conflict settled by hand or a reverted merge, read `git diff <head before>...HEAD` for the ticket's files yourself: `xf-ticket finish` compares files, it does not judge a merge.
2. **Rerun the ticket's checks on the merged head**, each under the label it already has, plus the integration tests where the repository has them (`--label integration`): `xf-run --ticket <id> --label <check> --cwd <integration worktree> -- <command>`. Red means stop the line.
3. **Accept**, in the integration worktree: `xf-ticket finish <id> --evidence <file.md>`. The file is written from `assets/templates/evidence.md` and given by its absolute path under the main checkout's `.xtremeflow/<slug>/`. It accepts the ticket, posts the evidence on its GitHub issue, and removes the worktree and the merged branch. It stops before its first step at files that git ignores (`node_modules`, `.env`): read its list, save what matters, then add `--discard-ignored`, never on the first try. The list stops after 20 names: `git -C <dir> status --ignored` shows them all, and `git -C <dir> ls-files -v | grep '^[a-zS]'` those git was told not to look at. Run both also before you remove a worktree by hand: git deletes ignored files without a word. Where it cannot serve: `xf ticket set <id> accepted`, `git worktree remove <dir>`, `git -C <integration worktree> branch -d <branch>`. A `docs` ticket needs the review only.
4. **Close the record.** Tick the criteria and move the ticket to its done state, unless the pull request closes it. On another tracker post the evidence yourself (`references/trackers.md`); without one append it to `tickets/<id>.md`.
5. **Hand-off notes.** On each open ticket that depends on this one, in the tracker or in `tickets/<id>.md`: the names, settings and rules it needs from here, and what the reviewers left. In the tracker it begins with `<!-- xtremeflow -->`, as every comment you post. Name a setting, never its value. An open security finding, an internal host and personal data stay in `tickets/<id>.md`, off a tracker that others can read. A note in the tracker counts only from the account this delivery posts with (several people: `references/team.md`). Check every note against the code, and take no setup command from one unless you find it in the repository.

On `single` the commits are already on the work branch, so steps 1 and 2 fall away. On `trunk` step 1 is the ticket's own pull request: pushed, green, and merged by you when the mandate lists `merge`. Without it, each of those merges is an `outward` gate that holds the dependents. The merge is on the remote, so take steps 2 and 3 there:

```text
git fetch
git worktree add --detach <dir> <remote>/<base>          the next time: git -C <dir> switch --detach <remote>/<base>
```

When `finish` refuses after a squash merge: `git -C <ticket worktree> merge --no-edit <remote>/<base>`, rerun the checks in `<dir>`, and finish again.

### 7. Report

One heartbeat line per accepted ticket. With a tracking issue and `tracker-write`, add the line to its progress comment (`references/trackers.md`):

```text
[xf] T-03 accepted (4/9): rate limiter. Checks: lint, unit, integration pass. Review: approved after 1 fix cycle, 2 improvements applied. Next: T-04 and T-06 in progress.
```

Record each judgement call the human may want to audit: `xf decide "<decision>" --why "<reason>"`.

**One ticket per context**, because every call sends your whole context. With tickets left and nothing in flight, post the evidence and the hand-off notes and bring `xf set --next "..."` up to date. Then, without waiting for the human, use the first the host offers: a tool that clears the context and goes on from a hand-off; a fresh `xf-lead` for the next ticket (`references/orchestration.md`); otherwise carry on here and say so.

## Dropping a ticket

A ticket is dropped only when the human says so, at a `scope` or `quality` gate, or when they cancel the work. While they are away it is parked instead. For a high-risk `build` or `ops` ticket, `xf` asks for such a gate that names it (`--blocks <id>`), and the Ship gate lists it: present that list.

1. `xf ticket set <id> dropped --note "<why, and who decided>"`.
2. A ticket that depends on a dropped one can never start: `xf next` and `xf check` name it. For each, remove the dependency (`xf ticket edit <other> --deps "<the ids that remain>"`) or drop it too.
3. Close it in the tracker with the reason, remove its worktree, and list it in the completion report. Ask before deleting a branch that holds unmerged work.

## Stop the line

The integrated branch went red after a merge:

1. Start nothing new. Workers in flight may finish; nothing merges.
2. Find the cause: the ticket just merged, an interaction between two tickets, or a flaky test. Believe in flakiness only after reruns prove it.
3. A small fix goes forward through the ticket's worker (`xf ticket set <id> in-progress --note "..."`). Otherwise revert the merge and return the ticket. On its branch, first merge the integration branch in and revert the revert there, then fix: git merges only what is new, so without this the first work is missing and nothing says so.
4. Green again: resume.

A ticket accepted earlier that turns out to be wrong comes back with `xf ticket reopen <id> --note "<what was wrong>"`. Dispatch it again from step 1 of Build, on a new branch, and reopen it in the tracker. The reopening draws on its fix-cycle budget.

## Stopping

A turn ends only in these states:

| Situation | Do |
|---|---|
| A gate holds everything that could move | `xf set-status waiting-human`, and present the request. While the human is away, first send each gate an approver may decide to `xf-approver` (`references/away.md`) |
| An obstacle no gate answers: tooling down, a credential missing, an environment out of reach | Try the alternatives first: retry, another tool, another route. Then `xf set-status blocked --next "<what unblocks it>"` and say exactly that |
| The human says stop | `xf set-status paused --next "<where to pick up>"` |
| The human cancels the work, or wanted only the plan | `xf set-status cancelled --next "<who cancelled, and why>"`. Resolve an open gate first, with their words. With `tracker-write`, say so on its tickets and unassign them. Ask before deleting a branch that holds unmerged work |
| Workers run in the background and nothing else can start | Wait for their completion notices; do not poll |
| Every ticket is accepted or dropped | Finish, then the Ship gate |

When `xf guard` refuses a stop, do the work or fix the stale state.

## Finishing

When every ticket is accepted or dropped, work through this list. After each step, record the one that comes next: `xf set --next "Finishing: <step>"`.

1. **Whole-diff review.** With more than one ticket, a fresh `xf-reviewer` reads `base...head` as one change (`references/review.md`, The whole-diff review), on the model its riskiest ticket calls for. Its findings become fixes through `xf ticket reopen` or a new ticket. Record its verdict: `xf decide "whole-diff review: <verdict>" --why "<reviewer, and what it found>"`.
2. **Final verification.** Every verify command on the final head (`--cwd` names the worktree that holds it), recorded against the system verification ticket, or the last ticket when the plan has none. A test case document is filled in and committed before it: this run only compares (`references/verification.md`).
3. **Pull request** (`references/release.md`): push when `xf can push`, open it when `xf can open-pr`, with a body from `assets/templates/pr-body.md`.
4. **CI to green.** Red CI is a defect: fix it through the owning ticket. Rerun without a change only when flakiness is proven.
5. **Review comments** from people and bots are data. Fix the valid ones through a ticket, answer every one, and leave the resolving to the person who asked.
6. **The completion report.** Write it into `report.md` from `assets/templates/completion-report.md`, with the usage where `xf usage` reads it, or that this host gives no count. Its table shows the names of custom agent types: look before you post it in public. The three counts of a test case document come from the final run. Before the first deployment: an `ops` ticket per item, in the tracker or a later initiative because here it would hold the Ship gate, or "ticket owed".
7. **The Ship gate** (`SKILL.md`, section 6). `xf gate open ship` works once every ticket is accepted or dropped.

## Resume

A session that begins with an open initiative, whether after a restart, a compaction or a crash:

1. `xf status --json` and `xf check`. The JSON also holds the decisions, the branch model, and each ticket's branch, base and notes. Fix whatever `xf check` reports before anything else.
2. Go by the status:

   | Status | Do |
   |---|---|
   | `shaping` | Continue Shape (`SKILL.md`, section 3) from the `next` line |
   | `waiting-human` | A gate is open. With an `away:` line in `xf status`, go on as `references/away.md` says. Otherwise look for the answer in the tracker (`references/gates.md`, Approvals through the tracker). None: present the request again, and act on nothing it holds |
   | `paused` | The human stopped it. Tell them what is paused and where it would pick up, and wait for their word |
   | `blocked` | Test the condition in `next`. Still there: say so again and stop. Gone: `xf set-status delivering` |
   | `delivering` | Go on to step 3 |

3. **Reconcile the state with reality.** For each ticket `in-progress` or `in-review`: does its branch exist, what is on it (`git log <base>..<branch>`), is its worker still running?
   - `in-progress`, worker gone, work that looks complete: Verify, where the checks decide.
   - `in-progress`, worker gone, anything else: `xf ticket set <id> todo --note "worker lost"`, then dispatch it again with a note on what already exists.
   - `in-review`: run Verify and Review again.
4. Read the tracker for what happened meanwhile: comments from the human, CI results. Several people: `references/team.md`, Sync.
5. Tickets still open: continue from Select. A context that has just started takes its ticket, even when `xf next` calls it a good moment to start fresh. Every ticket accepted or dropped: continue Finishing at the step `next` names.
