# Review: independent, proven, and improving

A review has two outputs: the defects that block the change, each with proof, and the improvements that would make it simpler, each with the code. A review that returns neither on a non-trivial diff has not been done.

The report format is in `roles/xf-reviewer.md`. This file is the method.

## Setup

1. Read the ticket and its acceptance criteria. They define correct.
2. Read the whole diff, `git diff <base>...<head>`, then the code around it: callers, callees, the tests.
3. Check the recorded evidence, and rerun whatever is cheap.

You judge the diff as the next maintainer will meet it: without the author's explanation.

## The lenses

Take one pass per lens. A single pass that tries to see everything sees the obvious.

**Correctness.** Trace each changed path with a concrete input.

- Does the code do what each criterion says, and nothing the ticket did not ask for?
- What happens with empty, missing, boundary, oversized and duplicate input?
- What happens when each dependency fails, times out, or answers twice?
- Is state left consistent on every exit: transactions, locks, files, partial writes?
- Is anything wrong under concurrency, retries, time zones, or a clock that moves?

**Security.** Every new entry point, data flow and privilege (`references/security.md` for high-risk work).

- Is input validated where it enters, and output encoded where it leaves?
- Is authorization checked on the server for every new operation, for this user and this object?
- Can any value reach a query, a shell, a path, a URL or a template unescaped?
- Do secrets or personal data reach logs, errors, responses or the repository?
- Is every added dependency maintained, licensed for this use, and needed at all?

**Design and simplicity.**

- Is this the simplest design that meets the criteria? What could be deleted?
- Does it follow the design document and the architecture around it, in the right layer?
- Does it match the practice named under **Best practice this follows**, in the ticket or the design? A departure with no reason is a finding.
- Does it duplicate something the codebase already has?
- Does every abstraction have a second use today?
- What does it couple that was separate before?

**Tests.**

- Does every criterion have a test that would fail without the change?
- Do the tests assert behaviour, or the implementation?
- Which realistic case has no test?
- Will any test flake: a sleep, an order dependency, shared state, the real network?

**Craft.** Hold the diff to `references/craft.md`.

- Every item on the slop tables, in code, tests and prose.
- Names, idiom and structure consistent with the neighbours.
- No change unrelated to the ticket.

**Operability**, where the change runs in production.

- Does a new failure mode leave a log line or a metric that names it?
- Is anything unbounded on a hot path: a query per item, a loop over all rows, a payload with no limit?
- Is the migration or contract change safe to deploy and to roll back (`references/change-safety.md`)?

## Findings

A finding blocks the change. It needs a location, proof, impact and a specific fix.

| Severity | Meaning |
|---|---|
| CRITICAL | Data loss or corruption, a security hole, a crash on a main path, a broken contract |
| HIGH | Wrong behaviour on a realistic path, an unmet criterion, a criterion with no test, an unsafe migration |
| MEDIUM | Wrong behaviour on an edge path, a design that the next change will break, heavy slop |

Proof is the input or the path that triggers the problem, traced through the code or reproduced. A suspicion you cannot prove goes under **Not reviewed**, with the test that would settle it.

## Improvements

Each improvement names the location, says what and why, **gives the replacement code or the exact lines to delete**, and states what it removes.

Look for them in this order:

1. **Delete**: code no criterion needs, a parameter nobody passes, a branch that cannot run.
2. **Simplify**: a layer that can go, a function that can be inlined, a conditional that collapses.
3. **Reuse**: an existing helper or a standard call that replaces new code.
4. **Clarify**: a name that misleads, a structure that hides the intent.

```text
src/billing/invoice.ts:41-58 - the loop rebuilds groupBy from utils/collections.ts
  Replace with:  const byCustomer = groupBy(lines, (line) => line.customerId);
  Removes: 16 lines, one mutable map.
```

Report the improvements that matter, seven at most. Leave out what the formatter decides and any preference the codebase does not already hold.

## Verdict

- **APPROVE**: nothing blocks. Improvements may still be listed, and the author answers each one.
- **CHANGES REQUIRED**: a CRITICAL or HIGH finding is open, or the MEDIUM findings together make the change unsound.
- **BLOCKED**: the review could not be done. Say what is missing.


## Reviewing a fix

1. Confirm that each finding is fixed at its cause, not hidden.
2. Review what the fix touched, and what it could have broken.
3. Raise a new finding only if the fix introduced it, or it is CRITICAL or HIGH and was missed.
4. An improvement the orchestrator declined stays declined.

## The whole-diff review

Before the pull request, one reviewer reads the entire change as a single diff. Each ticket has been reviewed on its own. This pass looks for what only shows across them:

- the same thing solved twice in two tickets
- names and patterns that drifted between tickets
- scaffolding that an early ticket added and a later one made unnecessary
- an end-to-end path that no single ticket owned: its errors, its permissions, its tests
- docs, changelog and configuration that still describe the old behaviour

## Reviewing on request

When the human asks for a review of a pull request, a branch or a diff, run the same lenses and report to them. Posting comments on the pull request is an outward action: do it when they ask for it.

## For the orchestrator: reading a review

- A report that does not say what was read and which checks were rerun goes back.
- An approval with no findings and no improvements on a non-trivial diff gets a second reviewer or a second look from you.
- Record the verdict as given: `xf review <id> approve|changes --by "<reviewer, model>" --note "<findings>"`, and with `changes` the cause of each blocking finding (`--cause`, `references/deliver.md`, Review). A finding of `xf-qa` goes in with its tests, so that a run can clear it (`references/deliver.md`, Review).
- Put what only a deployment can settle on its list (`references/operations.md`, Before the first deployment).
- Rule on every item (`references/deliver.md`, Decide). The default for an improvement that removes code is to apply it.
