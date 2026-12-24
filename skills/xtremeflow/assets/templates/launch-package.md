<!-- xtremeflow -->
# Launch: <title>

## Goal

<Two lines.>

## Plan

| Ticket | Type | Risk | Depends on | Model, effort | Delivers |
|---|---|---|---|---|---|
| T-01 | <type> | <risk> | <ids> | <model>, <effort> | <the outcome> |

First wave, in parallel: <ids>. Critical path: <ids>.

<Several people:> Owners: <name>: <ids>. Claims on: <remote>.

## Proof

| Ticket | How it will be proven |
|---|---|
| T-01 | <checks, and the evidence it owes> |

System verification: <the ticket, and what it runs>.

## Risks and one-way doors

- <risk>: <mitigation>
- One-way door: <decision>. Approving this launch approves the decision. A step that destroys or migrates data, and every irreversible step on critical risk, still stops at its own `one-way-door` gate with the rehearsal.

## Before the first deployment

- <what only a deployment can settle, or "nothing yet">

## How it will run

- Branch model: <single | integration | trunk>, landing on `<branch>` through <one pull request | a pull request per ticket>
- Tickets published to: <tracker>. Documents: <where the PRD, the design and the ADRs will live>
- Orchestrator's model: <model>. Team ceiling: <from `brief.md`, or none>
- The host will still prompt for: <commands>, unless you allow them

## Mandate requested

- [ ] `commit`: commit on the initiative's branches
- [ ] `push`: push those branches
- [ ] `open-pr`: open and update the pull request
- [ ] `tracker-write`: create, update and close the tickets, and post evidence on them
- [ ] `merge` (`trunk` only; otherwise the Ship gate asks for the merge): merge each ticket's pull request, once CI is green and its required reviews approve
- [ ] `companion-agents`: run <which CLI> as <which role>

Limits: <n, worked out as in `references/planning.md`, The launch package; 1 on `single`> parallel writers (widest wave: <w> tickets; lowered by <what, or nothing>), <n> fix cycles per ticket.

I will stop and ask when a gate condition appears: scope, design, a one-way door, security, spend, quality, an outward action not listed above, or anything in production.

## The decision

Approve this plan and this mandate? Recommendation: <yours>.
