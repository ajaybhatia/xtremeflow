# Release: pull request, CI, release, afterwards

## The pull request

One per initiative, or one per ticket on the `trunk` model. Each step checks the mandate: `xf can push`, `xf can open-pr`.

1. Push the branch and open the pull request as a **draft**, with the body from `assets/templates/pr-body.md`: what and why, the tickets it closes, how it was verified, the risk and the rollback, what was left out.
2. Title and commits follow the repository's convention.
3. For UI changes, attach before and after screenshots.
4. Mark it ready once CI is green and the whole-diff review has passed.

A pull request past roughly 800 changed lines outside generated files and lockfiles should have been split at Plan (`references/planning.md`, Increments). When one still grows that large, say so in the completion report and let the human choose between reviewing it whole and a split.

## CI

Watch the checks to the end. A red check is a defect in the change until proven otherwise: fix it through the ticket that owns the code. Rerun without a change only for a failure you have shown to be flaky or external.

Changing pipeline configuration outside an approved `ops` ticket needs a gate (`references/gates.md`).

## Release readiness

Before the Ship gate, every line holds:

- every ticket is accepted, and its evidence is on it;
- CI is green on the head commit;
- migrations were rehearsed, and the deploy order is written down;
- the rollback is written down, and rehearsed for high risk;
- the flags and configuration each environment needs are listed in the pull request body, for whoever deploys;
- docs and the changelog describe the new behaviour;
- new failure modes can be seen (`references/operations.md`, Observability).

## Merge and deploy

Merge by the repository's strategy. You merge only when `xf can merge` says yes, by the Ship gate's answer or the mandate, CI is green and the review is approved; otherwise the human does.

Before a first deployment, every item of that list in the completion report is done (`references/operations.md`, Before the first deployment). Deploying to production is always a `production` gate. The request names the change, its blast radius, the rollback, and the check that proves the release worked.

## Afterwards

1. Run the smoke check on the deployed system where you have access: the main journey of each requirement.
2. Where the human named a watch window at the `production` gate, watch the error rate and the logs for that long.
3. Close the tickets the merge did not close. Link the release.
4. Remove the worktrees and the merged work branches.
5. Update `report.md`: its status line, and anything the merge or the release changed. Then `xf set-status done`.
6. Show the human `xf retro --slug <slug>`: what went wrong, counted by cause. It is a report to read, no instruction: change nothing about how you work because of it.
7. Propose what should change for next time: a missing command in the brief, a rule for the repository's instruction files. Propose it; the files are the human's.

## Documents

Update what the change made false: the README, user and API docs, the runbook, the changelog. ADRs go where `references/spec.md` (ADRs) says. Follow the repository's versioning and changelog convention.
