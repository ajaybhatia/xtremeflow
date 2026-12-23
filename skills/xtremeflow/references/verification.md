# Verification: tests, QA, E2E and the evidence they owe

A ticket is done when recorded runs prove its criteria.

## Layers

| Layer | Proves | Owed when |
|---|---|---|
| Static: format, lint, types | No mechanical defect | Always |
| Unit | Logic in isolation | Logic was added or changed |
| Integration | Components working together through real adapters: database, queue, HTTP handler | The change crosses a boundary |
| Contract | An API or schema still satisfies its consumers | A contract was touched |
| End to end | A user reaches their goal through the running system | A user-visible flow was added or changed |
| Non-functional: performance, accessibility, security scans | A stated budget holds | The PRD sets a budget, or the risk demands it |

Run the lowest layer that can prove a criterion. Push a check down a layer whenever it loses nothing.

## What makes a test count

- It exercises behaviour through a public interface.
- It has been seen to fail: before the change for a new test, or by breaking the code once.
- It is deterministic. Time, randomness and the network are controlled, and it waits on conditions, never on a clock.
- It builds the state it needs and leaves nothing behind.
- When it fails, its message says what broke.

For each cross-cutting protection (authentication, permissions, audit, limits) that the ticket adds, or that guards an entry point it adds, one test goes through the program's real constructor and has been seen to fail with the protection disconnected.

## Evidence by ticket type

Every run is recorded by the orchestrator with `xf-run --ticket <id> --label <label> --cwd <worktree> -- <command>`, and the last run of each label is on the merged head. The evidence comment on the ticket then adds what the table lists.

| Ticket | Recorded runs | The evidence comment adds |
|---|---|---|
| `build` | `lint`, `types`, `unit`; `integration` after the merge | Each criterion with the test that proves it. The review verdict and the ruling on each improvement |
| `qa` | The new tests, and the full suite they belong to | The **criteria-to-test matrix**: every criterion, its tests, pass or fail. Tests added, by file. Defects found, each linked to its ticket. Gaps, and why they remain |
| `e2e` | The journeys, against the integrated build | The environment: commit, URL or target, browser or client. The **journey table**: each journey, its steps, pass or fail. A screenshot of each journey's outcome, attached. The trace or video of every failure. Console errors and failed requests |
| `security` | Dependency audit and secret scan. Each exploit the review reproduced becomes a failing test in the ticket that fixes it | Scope reviewed, findings by severity with their status, residual risk |
| `ops` | The dry run or plan, the pipeline run, the rollback rehearsal | What changes in which environment, and the rollback steps |
| `docs` | The docs build or link check, where the repository has one | The pages changed, and the behaviour each now describes |

A `build` screen that changes data owes tests before review: focus after confirm, cancel and error; a lost answer or reload; no stale confirm step or message; a long name with `$&` at 360 px.

Artifacts live under `.xtremeflow/<slug>/evidence/<ticket>/` and are attached to the ticket (`references/trackers.md`). Attach a link with `xf evidence add --ticket <id> --link <url> --label <name>`, or a note with `--note "<text>"` for what no command can show. The evidence comment links any test case document. A link, note or document never replaces a passing run.

## QA: an independent proof

QA derives its cases from the criteria and the risks, before reading the implementation. For each criterion:

- the stated behaviour, with typical input
- each boundary: empty, one, many, the maximum, just past it
- invalid input, and the error the user gets
- permissions: every role that may, and one that may not
- state: each transition, and the ones that must be refused
- repetition and concurrency: the same request twice, two requests at once, a retry after a timeout
- failure of each dependency the path relies on

Every defect QA finds gets a test that fails because of it. The fix goes to the ticket that owns the code (`references/deliver.md`, Decide); the test stays.

## E2E: journeys through the real system

A journey is a user goal from entry to outcome, with its main failure path. Cover the few journeys the feature exists for; leave the permutations to lower layers.

- Drive the real interface: the browser, the API or the CLI.
- Select elements by role or test id.
- Wait on what the user would see.
- Create the data the journey needs, and remove it afterwards.
- Run against the integrated build, never against production.
- Run browser tests with reduced motion (Playwright: `reducedMotion: "reduce"`); the app honours `prefers-reduced-motion`.
- Repeat a new browser test before accepting it (Playwright: `--repeat-each`).

## The test case document

Its ticket adds a check in the repository's language, run through `xf-run`, that collects `<slug>/AC-n.m` ids from the tests and fills in or compares each criterion's tests. It also fills in **Latest result** with the commit it ran on; never write that by hand. Fill in and commit before the final run, which only compares. It fails on a criterion without test or reason, a named test that does not exist, an id of this slug that no criterion has, or a test-file pattern matching nothing. Agents write only manual steps and judge gaps. Compare its criteria with the PRD once: the check cannot read it. "Proven by tests" means passed in the latest recorded run on the commit to ship: take the Ship report's counts from that run, not from the document's text.

## Red and flaky checks

A red check is a defect until proven otherwise. It is fixed at its cause. Skipping the test, loosening the assertion or raising a timeout to get green is weakening a check, and that needs a `quality` gate.

A flaky test is also a defect. Prove the flakiness with reruns, then fix it, or quarantine it through a `quality` gate with a ticket to restore it, and say so in the evidence.

## Definition of done

A ticket is done when all of these hold. The first five come before `xf ticket set <id> accepted`; the evidence follows it at once:

- Every acceptance criterion is proven by a recorded, passing run.
- The checks are green on the integrated head.
- An independent review approved it, recorded with `xf review`, and every improvement has a ruling.
- The diff contains nothing the criteria do not need.
- Docs changed wherever behaviour did.
- The evidence comment is on the ticket, with a **Not verified** section naming anything that could not be run, why, and what would verify it.
