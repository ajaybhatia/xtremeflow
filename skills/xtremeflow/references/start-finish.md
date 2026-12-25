# Start, stop and finish

The steps around the loop of `references/deliver.md`.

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

## Dropping a ticket

A ticket is dropped only when the human says so, at a `scope` or `quality` gate, or when they cancel the work. While they are away it is parked instead. For a high-risk `build` or `ops` ticket, `xf` asks for such a gate that names it (`--blocks <id>`), and the Ship gate lists it: present that list.

1. `xf ticket set <id> dropped --note "<why, and who decided>"`.
2. A ticket that depends on a dropped one can never start: `xf next` and `xf check` name it. For each, remove the dependency (`xf ticket edit <other> --deps "<the ids that remain>"`) or drop it too.
3. Close it in the tracker with the reason, remove its worktree, and list it in the completion report. Ask before deleting a branch that holds unmerged work.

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
