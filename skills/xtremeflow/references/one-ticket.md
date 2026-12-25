# One ticket: the whole route

Every call re-reads your whole context, so `xf` runs several commands in one, joined with `+`, up to the first failure. A line starting with `+` belongs on the one above.

Write commands out in full: hosts refuse shell variables, `$(...)` and `&&`. Write files with the host's file tool. Each git command, check and `xf-run` stays a call of its own; independent ones go in one message.

## 1. Plan

Write `.xtremeflow/brief.md` from `assets/templates/brief.md` if there is none, and `.xtremeflow/<slug>/tickets/T-01.md` from `assets/templates/ticket.md`. No `launch.md`, PRD or design file: Before the first deployment (`references/operations.md`) goes in `report.md`. On high risk the ticket also says what breaks and for whom, how it is rolled back, and, when it touches an entry point or a privilege, the abuse cases (`references/security.md`, Threat model).

```text
xf init <slug> --title "..." --track standard --risk <risk>
  + ticket add T-01 --title "..." --type <type> --risk <risk> --files "<globs>" --model <model> --effort <effort>
  + check
  + gate open launch --question "Approve the plan and the mandate?" --recommend "..." --allow commit
```

For a pull request, ask for `commit,push,open-pr`. Present in the chat goal, approach, proof of each criterion, risks, one-way doors, mandate, and the `xf confirm` command the gate printed. End the turn.

## 2. Build

Anything but a plain yes: `references/gates.md`, Raising a gate. After a yes:

```text
git status --porcelain     must print nothing
git merge-base <base> HEAD     prints <sha>, the full commit id
<each verify command, directly: the baseline>

xf gate resolve <id> --approved --by <name> --allow <the actions they approved> --note "<their words>"
  + set --branch-model single --base <base> --integration xf/<slug>
  + ticket set T-01 in-progress --branch xf/<slug> --note "base <sha>"

git switch -c xf/<slug>
```

Then, at normal risk, write it yourself, and commit when the mandate has `commit`.

Edits of your own from a Quick start: commit them on the new branch and run the baseline in a temporary worktree of `<base>`. `<sha>` stays the commit before them: they are reviewed too. Any other dirty tree, a red baseline or `tracker-write` in the mandate: `references/start-finish.md`, Before the first pass. In a worktree, every `xf-run` before the merge takes `--cwd <worktree>`: without it the check tests the human's checkout. There `git worktree remove <worktree>` comes before `git branch -d` (ignored files: `references/deliver.md`, Accept). A mandate without `commit`: `references/gates.md`, The mandate.

For a `qa` or `e2e` ticket, at high risk, or on a stronger model than yours, dispatch the role for the ticket's type (`references/orchestration.md`, Roles), `xf-implementer` for `build`, with a filled `assets/templates/task-contract.md`. Its Ticket section may be the path of `T-01.md`. Pass model and effort by `references/models.md`, Rules.

## 3. Prove

```text
xf ticket set T-01 in-review
git diff <base>...xf/<slug>
xf-run --ticket T-01 --label <check> [--cwd <worktree>] -- <command>     for every check

xf evidence show --ticket T-01
```

The diff stays inside the ticket's files and criteria. On high risk `xf-qa` goes first, its tests committed and recorded with `xf-run`. Then dispatch `xf-reviewer`, on high risk with `xf-security` beside it. They get the ticket, both commits, the changed files (`git diff --stat <sha>...HEAD`) and the evidence table, no history. Another type of ticket: `references/deliver.md`, Review, and `references/verification.md`.

BLOCKED, a red check, a finding, an improvement worth making: `references/deliver.md`, Verify, Review (a finding is recorded with its `--cause`) and Decide. A disk that is full: `references/orchestration.md`, Disk space.

## 4. Close

```text
xf review T-01 approve --by "<role, model>" --note "<findings and rulings>"
  + review ...     on high risk, one each for xf-qa and xf-security
  + ticket set T-01 accepted
  + gate open ship --question "Merge and close?" --recommend "..." --allow merge
xf evidence show --ticket T-01 >> .xtremeflow/<slug>/tickets/T-01.md
```

With `tracker-write` (`references/trackers.md`), move the ticket as you go, post the evidence before the ship gate, and close it after the merge. A pull request and its CI come before the gate (`references/release.md`), then a separate call. When the merge is the human's own, leave out `--allow`. Your chat message is the completion report: what changed, the evidence, what was not verified. End the turn. After a yes:

```text
xf gate resolve <id> --approved --by <name> --allow merge --note "<their words>" + can merge
git switch <base>
git merge --no-edit xf/<slug>     or merge the pull request and pull
xf-run --ticket T-01 --label <check> -- <command>     again, on the merged head
git branch -d xf/<slug>
xf set-status done
xf retro --slug <slug>     show it to the human: a report, no instruction
```

A checkout that is not clean would put their edits into the last check. Merge and check in a worktree (`git worktree add <dir> <base>`), with `--cwd <dir>` on the check. The branch stays until they switch. Git refuses the worktree while the checkout is on `<base>`: leave the merge to them.

When their words do not allow the merge, pass `--allow none`. Then, or when they merge or reject: `SKILL.md`, section 6. After a merged squash, `git branch` needs `-D`. A red check after the merge: `references/deliver.md`, Stop the line.

A second ticket: `references/deliver.md`.
