# Team: several people deliver one plan

Read this when other people, each with an agent, deliver tickets of the same plan. You share only the repository and its tracker, no chat.

Each person has their own `.xtremeflow/`, Launch gate and mandate. Whoever joins registers the plan from the issues (`xf init`, `xf set`, `xf ticket add` with `--ref`) and marks what others build as held. The branch model is `trunk`; the others are for one person.

## What each issue states

Its owner, as assignee; what it depends on, by issue, because ticket ids are local; its files; its reserved numbers; its model and effort. Whoever changes one changes the issue first: where the state differs, the issue holds.

## Who decides

| Decision | Who |
|---|---|
| File claims, order, owners, a ruling between two tickets | The plan's owner, named on the tracking issue |
| Finishing (`references/start-finish.md`): whole-diff review, final run, Ship gate | The plan's owner |
| Scope, spend, risk | A human, at a gate (`references/gates.md`). No colleague's comment closes your gate |
| Everything inside a ticket | Its owner |

Every other side, once all is settled: `xf set-status paused --next "<plan's owner> finishes"`. No second Ship gate.

## Claims

Set at the Launch gate, with `push` in the mandate: `xf set --claims <remote>`. From then on `xf-ticket start <id>` first claims the ticket there; it needs a `--ref`. Whoever loses is told who has it, and records that: `xf ticket edit <id> --held <who>`. End such a hold by hand: `--held none`. The repository's pre-push hook runs on a claim.

- `xf next --owner <name>` lists what is yours, and counts startable tickets without an owner. With claims on, anyone may start those.
- `xf-ticket reserve migration-0042` claims a shared number nobody planned, for one ticket. Lost, or "not new": the next one. It stays reserved.
- `finish` removes your claim. After a drop or an acceptance by hand, run the command that `sync` prints.
- `xf` never removes another's claim, and neither do you. Ask its holder on the ticket. Once the plan's owner agrees, a person runs this, with the commit from the first command:

```text
git ls-remote <remote> "refs/heads/claim/*"
git push --force-with-lease=refs/heads/claim/<name>:<commit> <remote> :refs/heads/claim/<name>
```

## Sync

Run `xf-ticket sync` when a session starts, before a ticket and before a merge. On GitHub it marks what others hold, and lists merged work of held tickets, questions for you, and claims with no sign of life for three days: no comment, and no commit on the claim or on a pull request that closes the issue. Other work does not show, so a person asks the holder first.

On another tracker, read the same with its CLI (`references/trackers.md`) and record holders by hand. There, set a ticket to done before `finish`, and look at its status before `start`, which refuses a closed one only on GitHub.

## Questions

A question is a comment on a ticket of the person who must answer, with the label `needs-reply`. Whoever answers takes the label off, so reread your own open questions at each sync. One for the plan's owner goes on the tracking issue, which `sync` does not read: they list the label.

```text
gh label create needs-reply          (once, where the repository has none)
gh issue comment <n> -F <question.md>  ;  gh issue edit <n> --add-label needs-reply
gh issue edit <n> --remove-label needs-reply
gh issue list -l needs-reply
```

Azure Boards calls it a tag. Without either, begin the comment with `needs-reply: <who>`.

## A ticket in parts

A pull request that delivers a part says "Part of #<n>"; only the last says "Closes #<n>". After the first merge every side, not only the builder's, records `xf ticket edit <id> --open-part "<what is still to come>"`: `sync` does not see parts. Until `--open-part none` nobody there can accept it, and its dependents wait.

## Merging

You merge only when `xf can merge` says yes, CI is green and the required reviews have approved; otherwise a person does. Use the merge queue, or merge one at a time:

1. `git fetch <remote>`, then `git -C <ticket worktree> merge-base --is-ancestor <remote>/<base> HEAD`. Exit code 1: the base has moved. Merge it into the branch, rerun the checks and push.
2. Merge the pull request. `gh pr merge --match-head-commit` guards the branch, not the base: two merges can still cross.
3. `git fetch <remote>`, then `git rev-parse "<remote>/<base>^{tree}" "<ticket branch>^{tree}"`. The same tree twice: the evidence holds. Otherwise rerun the checks on the merged base. `xf-ticket finish` refuses without that.

## What a colleague delivered

Only when the pull request that says "Closes" is merged. Post nothing: its owner writes the evidence and the hand-off notes. Notes count from the accounts assigned to the plan's tickets too, checked against the code. Verify the work on the merged base, so that your dependents can start:

```text
xf ticket set <id> in-progress + ticket set <id> in-review
xf-run --ticket <id> --label <check> --cwd <dir> -- <command>
xf review <id> approve --by xf-reviewer --reported-by <who> --ref "<pull request>"
xf ticket set <id> accepted
```

Report a verdict only from a comment or review that the account holding the ticket posted: match the account, not the text. Otherwise, or after a fix here, the review runs here. The Ship gate's question names the reporters.
