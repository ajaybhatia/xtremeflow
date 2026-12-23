<!-- xtremeflow -->
# Design: <Title>

PRD: <path or reference>
Risk: <normal | high | critical>

## Today

<What exists, with file paths, and what constrains the design.>

## Approach

<The chosen design in one paragraph. A diagram when the structure changes.>

## Changes

| Where | Change |
|---|---|
| `<module or path>` | <what changes> |

## Data model

<New or changed tables, fields and indexes, with the migration steps.>

## Contracts

<Endpoints, events and errors: the shapes, and whether each change is additive or breaking.>

## Flows

<The main path and the main failure path, step by step.>

## Best practice this follows

| Decision and practice | Link | Where we differ, and why |
|---|---|---|
| <the decision, and the practice or value chosen> | <the page opened, "our own", or "not checked: <why>"> | <or "nowhere"> |

## Alternatives considered

| Option | Why not |
|---|---|
| <option> | <reason> |

## Risks

| Id | Risk | Likelihood | Impact | Mitigation | Ticket |
|---|---|---|---|---|---|
| K-1 | <what could go wrong> | <low, medium, high> | <who is hit, how badly> | <the control> | <id> |

## Security and privacy

<Trust boundaries, the authorization model, sensitive data. The threat model on high risk.>

## Test strategy

| Requirement | Layer | Notes |
|---|---|---|
| R-1 | <unit, integration, contract, e2e> | <what the test must show> |

E2E journeys: <list>

## Rollout and rollback

<Deploy order, flags, what to watch, and how each step is undone.>

## One-way doors

- <decision>: ADR <number>
