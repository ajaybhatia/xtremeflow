# One ticket: the whole route

Every call re-reads your whole context, so the commands of one block go in one call, joined with `&&` (one at a time where the host refuses that). Gates, evidence and independence are those of the full loop.

## 1. Plan

Write `.xtremeflow/brief.md` from `assets/templates/brief.md` if there is none, and `.xtremeflow/<slug>/tickets/T-01.md` from `assets/templates/ticket.md`. No `launch.md`, PRD or design file. On high risk the ticket also says what breaks and for whom, how it is rolled back, and, when it touches an entry point or a privilege, the abuse cases (`references/security.md`, Threat model).

```text
xf init <slug> --title "..." --track standard --risk <risk>
xf ticket add T-01 --title "..." --type <type> --risk <risk> --files "<globs>"
xf check
xf gate open launch --question "Approve the plan and the mandate?" --recommend "..." --allow commit
```

For a pull request, ask for `commit,push,open-pr`. Present in the chat the goal, approach, proof of each criterion, risks, one-way doors and mandate, and the `xf confirm` command the gate printed. End the turn.

## 2. Build

Anything but a plain yes: `references/gates.md`, Raising a gate. After a yes:

```text
xf gate resolve <id> --approved --by <name> --allow <the actions they approved> --note "<their words>"
test -z "$(git status --porcelain)"
git switch -c xf/<slug>
xf set --branch-model single --base <branch> --integration xf/<slug>
<each verify command, directly: the baseline>
xf ticket set T-01 in-progress --branch xf/<slug> --note "base $(git merge-base <base> HEAD)"
```

Edits of your own from a Quick start come along: commit them on the new branch, as the point the worker starts from, and run the baseline in a temporary worktree of `<base>`. The recorded base stays the commit before them, so that they are reviewed too. Any other dirty tree, a red baseline or `tracker-write` in the mandate: `references/deliver.md`, Before the first pass. A mandate without `commit`: `references/gates.md`, The mandate.

Dispatch the role for the ticket's type (`references/orchestration.md`, Roles), `xf-implementer` for `build`, with a filled `assets/templates/task-contract.md`. Its Ticket section may be the path of `T-01.md`: the worker shares this checkout. High risk moves every role up one model tier (`references/models.md`).

## 3. Prove

```text
xf ticket set T-01 in-review
git diff <base>...xf/<slug>
xf-run --ticket T-01 --label <check> -- <command>     for every check
xf evidence show --ticket T-01
```

Read the diff: nothing outside the ticket's files and criteria. On high risk `xf-qa` goes first, its tests committed and recorded with `xf-run`. Then dispatch `xf-reviewer`, on high risk with `xf-security` beside it. They get the ticket, both commits and the evidence table, and nothing of the author's report. A ticket of another type: its reviewers are in `references/deliver.md`, Review, and its evidence in `references/verification.md`.

BLOCKED, a red check, a finding, an improvement worth making: `references/deliver.md`, Verify and Decide.

## 4. Close

```text
xf review T-01 approve --by "<reviewer, model>" --note "<findings and rulings>"     each verdict, QA included
xf ticket set T-01 accepted
xf evidence show --ticket T-01 >> .xtremeflow/<slug>/tickets/T-01.md
xf gate open ship --question "Merge and close?" --recommend "..." --allow merge
```

With `tracker-write`, move the ticket's state as you go, post the evidence comment before the ship gate (`references/trackers.md`), and close the ticket after the merge. A pull request and its CI come before the gate (`references/release.md`). When the merge is the human's own, leave out `--allow`. Your chat message is the completion report: what changed, the evidence, what was not verified. End the turn. After a yes:

```text
xf gate resolve <id> --approved --by <name> --allow merge --note "<their words>"
xf can merge
git switch <base> && git merge --no-edit xf/<slug>     or merge the pull request and pull
xf-run --ticket T-01 --label <check> -- <command>     again, on the merged head
git branch -d xf/<slug>
xf set-status done
```

When their words do not allow the merge, pass `--allow none`. Then, or when they merge or reject: `SKILL.md`, section 6. After a squash merge `git branch -d` refuses: check that the pull request is merged, then use `-D`. A red check after the merge: `references/deliver.md`, Stop the line.

A second ticket turns up: go on with `references/deliver.md`.
