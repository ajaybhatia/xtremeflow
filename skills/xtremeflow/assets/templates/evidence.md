<!-- xtremeflow -->
## Evidence: <ticket id> <title>

**<Accepted | Not accepted>** at `<commit>` on `<branch>`, <date>

### Acceptance criteria

- [x] AC-n.m <criterion>: `<the test or check that proves it>`

### Checks and verdicts

<the output of: xf evidence show --ticket ID>

### Rulings

After <n> fix cycles.

- Fixed: <severity> <finding>
- Improvement applied: <what>
- Improvement declined: <what>, because <reason>

### Criteria-to-test matrix (qa)

| Criterion | Tests | Result |
|---|---|---|
| AC-n.m | `<test names>` | <pass | fail> |

Tests added: <count, by file>. Defects found: <links>. Gaps: <what remains unproven, and why>.

### Journeys (e2e)

Environment: <commit, URL or target, browser or client>

| Journey | Steps | Result | Screenshot |
|---|---|---|---|
| <name> | <entry to outcome> | <pass | fail> | <attached image> |

Console and network errors: <none, or the list>

### Scope and findings (security)

<Scope reviewed, findings by severity with their status, residual risk.>

### Environments and rollback (ops)

<What changes in which environment, and the rollback steps.>

### Pages changed (docs)

<The pages changed, and the behaviour each now describes.>

### Not verified

- <what could not be run, why, and what would verify it>
